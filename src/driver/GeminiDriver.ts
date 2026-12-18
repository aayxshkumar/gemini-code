import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright";
import path from "node:path";
import { homedir } from "node:os";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { selectors, applySelectorOverrides } from "./selectors.js";
import { projectTrust } from "../config.js";
import { appUrl, isAppPage, isEnterprise, isSignInPage, siteName } from "./site.js";
import type { IGeminiDriver, GeminiResponse } from "./IGeminiDriver.js";
import {
  resolveModel,
  modelHelp,
  modelWithFallbacks,
  EXTENDED_THINKING,
  menuRowMatches,
  parseModelRows,
  parseThinkingRows,
  type LiveModel,
  type MenuRow,
  type ModelMenu,
} from "./models.js";
import { HTML_TO_MARKDOWN } from "./markdown.js";
import { geminiUrls } from "./geminiUrl.js";

const GEMS_URL = (): string => geminiUrls().gems;
const gemChatUrl = (id: string): string => geminiUrls().gem(id);

/**
 * Makes loopback addresses bypass any HTTP(S) proxy, by adding them to
 * NO_PROXY / no_proxy (keeping whatever is already listed).
 *
 * Playwright honours HTTP_PROXY / HTTPS_PROXY even for localhost. On a work
 * laptop with a company proxy set, its request to the browser's debug port
 * (http://localhost:9222/json/version) went to the proxy, which answered
 * 403 — and gemini-code couldn't attach to the browser at all. Exported for
 * the tests.
 */
export function bypassProxyForLoopback(env: NodeJS.ProcessEnv = process.env): void {
  const loopback = ["localhost", "127.0.0.1", "::1"];
  for (const name of ["NO_PROXY", "no_proxy"]) {
    const current = (env[name] ?? "").split(",").map((h) => h.trim()).filter(Boolean);
    if (current.includes("*")) continue; // already bypasses everything
    const missing = loopback.filter((h) => !current.includes(h));
    if (missing.length) env[name] = [...current, ...missing].join(",");
  }
}

/** Where `applySiteSelectors` looks for the user's own selector overrides. */
export function selectorOverridesPath(): string {
  return path.join(process.env.GEMINI_CODE_HOME || path.join(homedir(), ".gemini-code"), "selectors.json");
}

/**
 * Puts the consumer or Enterprise selector set in place, plus the user's
 * overrides. Called by every driver on construction and again by
 * `/enterprise`, so a switch mid-session takes effect at once.
 */
export function applySiteSelectors(): string[] {
  let overrides: Record<string, unknown> | undefined;
  const file = selectorOverridesPath();
  if (existsSync(file)) {
    try {
      overrides = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    } catch (err) {
      return [`ignoring ${file}: ${(err as Error).message}`];
    }
  }
  return applySelectorOverrides({ enterprise: isEnterprise(), overrides });
}

export interface Gem {
  /** The id in the URL: a slug for Google's premade Gems, an opaque id for your own. */
  id: string;
  name: string;
}

/**
 * Pulls a Gem's id out of a link to it, or undefined if it isn't one.
 *
 * Tolerant on purpose: the Gems page has been seen to use root-relative
 * links, but an absolute URL, a multi-account prefix (/u/1/gem/...), a query
 * string (?usp=sharing) or a trailing path segment must all still yield the
 * bare id. A plain prefix strip turned those into no Gems at all, or into an
 * id like "abc?usp=sharing" that the "did we land in the Gem" check could
 * never match. Pure so it's testable without a browser.
 */
export function gemIdFromHref(href: string): string | undefined {
  const m = /(?:^|\/)gem\/([^/?#\s]+)/.exec(href.trim());
  if (!m) return undefined;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/**
 * Picks the Gem a user meant from what they typed: its id, its exact name, or
 * enough of its name to be unambiguous. Pure so it can be tested without a
 * browser — the matching, not the clicking, is where the mistakes are.
 */
export function resolveGem(
  input: string,
  gems: Gem[]
): { ok: true; gem: Gem } | { ok: false; error: string } {
  const wanted = input.trim();
  if (!wanted) return { ok: false, error: "No Gem name given." };

  const byId = gems.find((g) => g.id.toLowerCase() === wanted.toLowerCase());
  if (byId) return { ok: true, gem: byId };

  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const exact = gems.filter((g) => norm(g.name) === norm(wanted));
  if (exact.length === 1) return { ok: true, gem: exact[0] };

  const partial = gems.filter((g) => norm(g.name).includes(norm(wanted)));
  if (partial.length === 1) return { ok: true, gem: partial[0] };
  if (partial.length > 1) {
    return {
      ok: false,
      error: `"${wanted}" matches several Gems: ${partial.map((g) => g.name).join(", ")}. Be more specific.`,
    };
  }
  return {
    ok: false,
    error: gems.length
      ? `No Gem matching "${wanted}". Available: ${gems.map((g) => g.name).join(", ")}.`
      : `No Gem matching "${wanted}" — this account has no Gems listed.`,
  };
}

/**
 * Timeouts. Generous by default and env-tunable: Gemini can think for a
 * long time on a big prompt (especially on Pro or with extended thinking),
 * and a response that's still streaming is not a failure.
 */
export const TIMEOUTS = {
  response: Number(process.env.GEMINI_CODE_RESPONSE_TIMEOUT_MS ?? 300_000),
  attachment: Number(process.env.GEMINI_CODE_UPLOAD_TIMEOUT_MS ?? 120_000),
  appShell: Number(process.env.GEMINI_CODE_SHELL_TIMEOUT_MS ?? 60_000),
};
/**
 * Where the Chrome profile lives.
 *
 * Global (~/.gemini-code/profile) so one login works from every project
 * directory once this is installed as a CLI — but an existing
 * ./.gemini-code-profile in the current project still wins, so upgrading
 * doesn't silently orphan a session you already signed into.
 * GEMINI_CODE_PROFILE overrides both.
 */
export function resolveProfileDir(cwd = process.cwd()): string {
  if (process.env.GEMINI_CODE_PROFILE) return path.resolve(process.env.GEMINI_CODE_PROFILE);
  // A project's own profile folder holds somebody's Google session: it's
  // used only when the user has trusted the project (permissions/trust.ts),
  // or the user config sets it explicitly above.
  const local = path.resolve(cwd, ".gemini-code-profile");
  if (projectTrust.trustedRoot === path.resolve(cwd) && existsSync(local)) return local;
  // GEMINI_CODE_HOME moves everything (app, profile, config) together.
  return path.join(process.env.GEMINI_CODE_HOME || path.join(homedir(), ".gemini-code"), "profile");
}

/** One row of the live model picker. */
export interface PickerEntry {
  label: string;
  description: string;
  selected: boolean;
  locked: boolean;
  submenu: boolean;
}

export interface GeminiDriverOptions {
  /** Where the persistent Chrome profile (cookies, login session) is stored. */
  userDataDir?: string;
  /** Run with a visible window. Keep this true — headless makes you look like a bot. */
  headless?: boolean;
  /**
   * Playwright browser channel. Default "chrome" launches your real,
   * installed Google Chrome rather than Playwright's bundled "Chrome for
   * Testing" binary — Google's login flow actively detects and blocks
   * sign-in on the latter ("this browser or app may not be secure"), since
   * it's a synthetic test build, not a regular consumer browser. Pass
   * undefined only if real Chrome isn't installed (`npx playwright install
   * chromium` as a fallback), but expect the login-block issue then.
   */
  channel?: "chrome" | undefined;
}

/**
 * Drives the Gemini web app through a real, persistent Chrome profile.
 *
 * One GeminiDriver instance = one open tab = one Gemini conversation thread.
 * Conversation memory is whatever Gemini's web UI itself keeps for that
 * thread — this class never manages context/history on its own.
 */
export class GeminiDriver implements IGeminiDriver {
  private context: BrowserContext | undefined;
  private page: Page | undefined;
  /** Set only by attach() — the CDP client handle, so close() can disconnect it. */
  private connection: Browser | undefined;
  /** Last-read picker label, e.g. "Flash Extended" — used to detect toggle state. */
  private currentModelLabel = "";
  /** Last level set here; the picker's label doesn't report it. */
  private thinkingLevel = "";
  private readonly userDataDir: string;
  private readonly headless: boolean;
  private readonly channel: "chrome" | undefined;
  // false when attach()ed to a browser the user launched themselves — in
  // that case close() must never touch it (see close()'s comment).
  private ownsBrowser = true;
  // true for a tab created by spawnTab(): close() closes that page only.
  private ownsPage = false;
  // How many model responses existed at the last sendPrompt(), so we can
  // tell a fresh reply apart from the previous turn's.
  private responseCountBeforeSend = 0;

  constructor(opts: GeminiDriverOptions = {}) {
    this.userDataDir = opts.userDataDir ?? resolveProfileDir();
    this.headless = opts.headless ?? false;
    this.channel = "channel" in opts ? opts.channel : "chrome";
    for (const note of applySiteSelectors()) console.error(`gemini-code: selectors: ${note}`);
  }

  /**
   * Launches and controls a brand-new Chrome instance end to end, sign-in
   * included. Google's login flow actively detects browsers driven over
   * the DevTools protocol (which is what Playwright always is, regardless
   * of channel) and can refuse to complete sign-in on them
   * ("this browser or app may not be secure") — that's Google's own
   * anti-automation control working as intended, not a bug here, and nothing
   * in this codebase tries to spoof or evade it. Prefer attach() below,
   * which sidesteps the problem entirely by never automating the login
   * step. Kept as a fallback for everything *after* login, or for accounts
   * where Google doesn't block it.
   */
  async launch(): Promise<void> {
    this.context = await chromium.launchPersistentContext(this.userDataDir, {
      headless: this.headless,
      channel: this.channel,
      viewport: { width: 1280, height: 900 },
    });
    this.page = this.context.pages()[0] ?? (await this.context.newPage());
    await this.page.goto(appUrl(), { waitUntil: "domcontentloaded" });
    await this.waitForAppShell();
  }

  /**
   * The Gem this driver is talking to, if any. Held because it has to be
   * re-entered: a Gem lives in the URL, so "New chat" leaves it, and each
   * worker tab starts outside it unless told otherwise.
   */
  private gem?: Gem;

  /**
   * Whether threads this driver starts should be Temporary chats. Set once
   * from config; re-applied after every "New chat", which drops out of it.
   */
  temporaryChats = false;

  /** Is the current thread a Temporary chat? */
  async isTemporaryChat(): Promise<boolean> {
    const page = this.requirePage();
    // The text lives in a tooltip that is in the DOM but visually hidden
    // until hover, so presence is the signal, not visibility.
    const count = await page.getByText(selectors.temporaryChatIsOnText).count().catch(() => 0);
    return count > 0;
  }

  /**
   * Switches the (empty) current thread to a Temporary chat. Only valid
   * before the first message of a thread — Google shows the toggle only
   * then. Never throws: a UI without the button just stays a normal chat.
   */
  async ensureTemporaryChat(): Promise<boolean> {
    // Gemini Enterprise has no Temporary chat; its history is the organisation's.
    if (isEnterprise()) return false;
    const page = this.requirePage();
    const on = page.locator(`${selectors.temporaryChatButton} >> visible=true`).first();
    // Right after "New chat" the header re-renders; neither button is
    // visible for a moment. Poll briefly for either state before giving up.
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      if (await this.isTemporaryChat()) return true;
      if (await on.isVisible().catch(() => false)) {
        await on.click({ timeout: 5_000 }).catch(() => undefined);
        await page.waitForTimeout(700);
        if (await this.isTemporaryChat()) return true;
      }
      await page.waitForTimeout(250);
    }
    return false;
  }

  /** Where a fresh thread starts: inside the Gem when one is selected. */
  private homeUrl(): string {
    return this.gem && !isEnterprise() ? gemChatUrl(this.gem.id) : appUrl();
  }

  /** The tab this driver works in, for read-only diagnostics like `gemini-code probe`. */
  get currentPage(): Page | undefined {
    return this.page;
  }

  get currentGem(): Gem | undefined {
    return this.gem;
  }

  /**
   * Lists the Gems on the account (yours and Google's premade ones).
   *
   * Reads them in a throwaway tab: the Gems list is its own page, so loading
   * it in the working tab would abandon the conversation in progress.
   */
  async listGems(): Promise<Gem[]> {
    const context = this.context;
    if (!context) throw new Error("Cannot list Gems before attach()/launch().");
    if (isEnterprise()) throw new Error("Gems are a consumer Gemini feature; Gemini Enterprise has none to list.");

    const page = await context.newPage();
    try {
      await page.goto(GEMS_URL(), { waitUntil: "domcontentloaded" });
      // The list renders client-side; wait for the first link rather than a
      // fixed sleep, but don't fail the whole call if there are none.
      await page.locator(selectors.gemLink).first().waitFor({ timeout: 20_000 }).catch(() => undefined);
      // A Gem card reads as up to three lines — an optional badge
      // ("Experiment"), the name, then the description — so the name is the
      // first line that isn't a badge. This note lives out here on purpose:
      // the injected script is one line to the page, and an escaped newline
      // inside a // comment in it truncated everything after it.
      // The page hands back raw hrefs; the id is parsed here in Node by
      // gemIdFromHref, so the tested parser is the one that actually runs.
      const raw = await page.evaluate(`(() => {
        const out = [];
        for (const a of document.querySelectorAll(${JSON.stringify(selectors.gemLink)})) {
          const lines = (a.innerText || "")
            .split(String.fromCharCode(10))
            .map((l) => l.trim())
            .filter(Boolean)
            .filter((l) => !/^(experiment|new|premade)$/i.test(l));
          if (lines.length) out.push({ href: a.getAttribute("href") || "", name: lines[0] });
        }
        return out;
      })()`) as { href: string; name: string }[];

      // De-duplicate: a Gem can appear both as a card and in a shortcut row.
      const seen = new Map<string, Gem>();
      for (const { href, name } of raw) {
        const id = gemIdFromHref(href);
        if (id && !seen.has(id)) seen.set(id, { id, name });
      }
      return [...seen.values()];
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  /**
   * Switches this tab into a Gem, so every later prompt carries the Gem's own
   * instructions and knowledge. Accepts an id or a name.
   */
  async useGem(idOrName: string): Promise<Gem> {
    const page = this.requirePage();
    const gems = await this.listGems();
    const match = resolveGem(idOrName, gems);
    if (!match.ok) throw new Error(match.error);

    await this.navigate(gemChatUrl(match.gem.id));
    await this.waitForAppShell();
    if (!page.url().includes(`/gem/${match.gem.id}`)) {
      throw new Error(
        `Opened the Gem "${match.gem.name}" but ended up at ${page.url()} — it may have been deleted.`
      );
    }
    this.gem = match.gem;
    return match.gem;
  }

  /** Resolves a name or id against the account's Gems, without switching to it. */
  async findGem(idOrName: string): Promise<Gem> {
    const match = resolveGem(idOrName, await this.listGems());
    if (!match.ok) throw new Error(match.error);
    return match.gem;
  }

  /**
   * Opens a separate tab that sits inside a Gem, for consulting it while the
   * main thread stays an ordinary Gemini chat (see tools/askGem.ts).
   */
  async spawnGemTab(gem: Gem): Promise<GeminiDriver> {
    const context = this.context;
    if (!context) throw new Error("Cannot open a Gem tab before attach()/launch().");

    const page = await context.newPage();
    // Close the tab if anything below fails. ask_gem reopens on its next
    // call, so a tab abandoned here would be one more orphan per failed
    // consult, each sitting in the user's window with nothing driving it.
    try {
      await page.goto(gemChatUrl(gem.id), { waitUntil: "domcontentloaded" });

      const child = new GeminiDriver();
      child.context = context;
      child.page = page;
      child.ownsBrowser = false;
      child.ownsPage = true;
      child.gem = gem;
      await child.waitForAppShell();
      child.temporaryChats = this.temporaryChats;
      if (this.temporaryChats) await child.ensureTemporaryChat();
      await child.claimTab(page);
      await child.markTab(`💎 gemini-code · gem: ${gem.name}`, { guardClose: true });
      if (!page.url().includes(`/gem/${gem.id}`)) {
        throw new Error(`Opened a tab for Gem "${gem.name}" but landed on ${page.url()}.`);
      }
      return child;
    } catch (err) {
      await page.close().catch(() => undefined);
      throw err;
    }
  }

  /** Leaves the Gem; later threads are ordinary Gemini chats again. */
  async clearGem(): Promise<void> {
    this.gem = undefined;
  }

  /**
   * Attaches to a Chrome window YOU already launched and signed into by
   * hand (see `npm run open-chrome` / README) — a completely normal,
   * unmodified, human-driven sign-in, so Google's automation detection
   * never enters the picture. Everything after this point (sending
   * prompts, reading responses) is automated as usual; only the
   * security-sensitive login step is deliberately kept manual.
   */
  async attach(cdpUrl = "http://localhost:9222"): Promise<void> {
    // The debug port is on this machine; never send that through a proxy.
    bypassProxyForLoopback();
    const browser = await chromium.connectOverCDP(cdpUrl).catch((err: Error) => {
      if (/\b403\b/.test(err.message)) {
        throw new Error(
          `The browser's debug port (${cdpUrl}) answered 403 Forbidden. Something between gemini-code and the ` +
            `browser refused the connection — usually a proxy or security tool that intercepts localhost. ` +
            `Add localhost and 127.0.0.1 to its bypass list (or to NO_PROXY), then try again.\n(${err.message.split("\n")[0]})`
        );
      }
      throw err;
    });
    this.ownsBrowser = false;
    // Keep the handle so close() can drop the CDP connection. Without this
    // the open websocket keeps Node's event loop alive and the process
    // never exits — scripts appeared to hang long after finishing.
    this.connection = browser;
    this.context = browser.contexts()[0] ?? (await browser.newContext());

    // Claim a tab nobody else is driving. Several gemini-code instances can
    // share one browser, and taking "the first Gemini tab" meant a second
    // instance would type into a tab another one was mid-conversation in —
    // both then fight over the same composer.
    const candidates = this.context.pages().filter((p) => isAppPage(p.url()));
    let claimed: Page | undefined;
    for (const candidate of candidates) {
      if (!(await this.isTabOwnedByAnother(candidate))) {
        claimed = candidate;
        break;
      }
    }

    if (!claimed) {
      claimed = await this.context.newPage();
      await claimed.goto(appUrl(), { waitUntil: "domcontentloaded" });
    }

    this.page = claimed;
    await this.claimTab(claimed);
    await this.waitForAppShell();
  }

  /**
   * Gemini is a client-rendered Angular app: `domcontentloaded` fires on an
   * near-empty shell, well before the sign-in button or composer exist in
   * the DOM. Without this, ensureLoggedIn()'s isVisible() check races the
   * app's own render and reads "not present yet" as "not logged in" — or
   * worse, as already logged in. Wait for either state to actually appear.
   */
  private async waitForAppShell(timeoutMs = TIMEOUTS.appShell): Promise<void> {
    const page = this.requirePage();
    // Gemini Enterprise signs out by redirecting to a sign-in host, where
    // neither control ever appears: that is a state too, not a timeout.
    const offApp = async () => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (isEnterprise() && this.offAppPage()) return;
        await page.waitForTimeout(500);
      }
      throw new Error("timeout");
    };
    await Promise.race([
      page.locator(`${selectors.signInButton} >> visible=true`).first().waitFor({ timeout: timeoutMs }),
      page.locator(selectors.composerInput).first().waitFor({ timeout: timeoutMs }),
      offApp(),
    ]).catch(() => {
      throw new Error(
        `Timed out waiting for the ${siteName()} app to render (neither the sign-in button nor the ` +
          "composer appeared). The page structure may have changed — run `gemini-code probe` and see " +
          "README › Gemini Enterprise, or recalibrate selectors.ts."
      );
    });
  }

  /**
   * Blocks until the profile is authenticated. If the sign-in button is
   * visible, it means this persistent profile has never logged in — that
   * has to happen once, by hand, in the visible window this opened.
   * We never touch credentials here.
   */
  /** Non-blocking read of the sign-in state, for `gemini-code doctor`. */
  async isLoggedIn(): Promise<boolean> {
    return !(await this.signedOut());
  }

  /** On Enterprise: the tab has left the app (a sign-in or SSO redirect, or the wrong tenant). */
  private offAppPage(): boolean {
    const url = this.page?.url() ?? "";
    return isSignInPage(url) || (!!url && url !== "about:blank" && !isAppPage(url));
  }

  /** A visible sign-in control, or — on Enterprise — a redirect off the app. */
  private async signedOut(): Promise<boolean> {
    const page = this.requirePage();
    if (isEnterprise() && this.offAppPage()) return true;
    const signIn = page.locator(`${selectors.signInButton} >> visible=true`).first();
    return signIn.isVisible().catch(() => false);
  }

  async ensureLoggedIn(
    timeoutMs = 5 * 60_000,
    /** A desktop app has piped stdin and a person in front of it, so it says so. */
    interactive = Boolean(process.stdin.isTTY)
  ): Promise<void> {
    const page = this.requirePage();
    // `.first()` alone isn't enough here: the page has multiple "Sign in"
    // elements and the first in DOM order is a hidden one (a collapsed nav
    // item), which would make isVisible() false even while a real,
    // clickable sign-in prompt is on screen. `>> visible=true` filters the
    // match list down to visible elements before `.first()` picks one.
    if (!(await this.signedOut())) return; // already signed in

    // A tab left open from before signing in still shows the button, so a
    // signed-in session looked signed out until someone reloaded it by hand.
    await this.navigate(this.homeUrl()).catch(() => undefined);
    await this.waitForAppShell().catch(() => undefined);
    if (!(await this.signedOut())) return;

    // Sessions do expire, so this isn't only a first-run path. Put the
    // window in front of the user rather than silently blocking on a
    // browser they may not even have visible.
    await page.bringToFront().catch(() => undefined);

    // Waiting 5 minutes for a human makes no sense with piped stdin — in a
    // script there is nobody to sign in, so say so and fail immediately
    // instead of hanging until the timeout.
    if (!interactive) {
      throw new Error(
        `Your ${siteName()} session is signed out, and this isn't an interactive terminal.\n` +
          "Run `gemini-code login` yourself, sign in in the Chrome window it brings up, then retry."
      );
    }

    const seconds = Math.round(timeoutMs / 1000);
    console.log(
      `\n[gemini-code] Your ${siteName()} session is signed out.\n` +
        "A Chrome window has been brought to the front — sign in there and I'll carry on automatically.\n" +
        `(waiting up to ${seconds}s; nothing here touches your credentials)\n`
    );

    const started = Date.now();
    let lastNotice = 0;
    while (Date.now() - started < timeoutMs) {
      if (!(await this.signedOut())) {
        // Enterprise sign-in can finish on a landing page that isn't the
        // organisation's app; open the link once more so the tab is on it.
        if (isEnterprise() && !isAppPage(page.url())) {
          await this.navigate(appUrl()).catch(() => undefined);
          await this.waitForAppShell().catch(() => undefined);
          if (await this.signedOut()) continue;
        }
        console.log("[gemini-code] Signed in — continuing.\n");
        return;
      }
      // A quiet heartbeat, so a long wait doesn't look like a hang.
      const waited = Math.floor((Date.now() - started) / 1000);
      if (waited - lastNotice >= 30) {
        lastNotice = waited;
        console.log(`[gemini-code] still waiting for sign-in (${waited}s)...`);
      }
      await page.waitForTimeout(1_000);
    }

    throw new Error(
      "Timed out waiting for sign-in. Run `gemini-code login`, sign in, then try again."
    );
  }

  /**
   * Is another LIVE gemini-code driving this tab?
   *
   * Ownership is stamped into the page as a pid. Checking the pid is still
   * alive (cheap, and they're all local processes) means a tab left behind
   * by a crashed run is reclaimed rather than stranded forever.
   */
  private async isTabOwnedByAnother(page: Page): Promise<boolean> {
    const owner = await page
      .evaluate(() => (window as unknown as { __geminiCodeOwner?: { pid?: number } }).__geminiCodeOwner)
      .catch(() => undefined);
    const pid = owner?.pid;
    if (!pid || pid === process.pid) return false;
    try {
      process.kill(pid, 0); // signal 0 just tests for existence
      return true;
    } catch {
      return false; // owner is gone — the tab is free
    }
  }

  /** Stamps this process's ownership on a tab, surviving reloads. */
  private async claimTab(page: Page): Promise<void> {
    const script = `window.__geminiCodeOwner = { pid: ${process.pid}, ts: Date.now() };`;
    await page.addInitScript({ content: script }).catch(() => undefined);
    await page.evaluate(script).catch(() => undefined);
  }

  /** The conversation URL, once Gemini has redirected /app to /app/<id>. */
  currentThreadUrl(): string | undefined {
    const url = this.page && !this.page.isClosed() ? this.page.url() : "";
    return /gemini\.google\.com\/(?:gem\/[^/]+\/)?app\/[A-Za-z0-9_-]+/.test(url) ? url.split("?")[0] : undefined;
  }

  /**
   * Reopens a conversation by URL — the one an interrupted task was running
   * in — so a resumed task keeps the whole thread, not just a summary of it.
   * False when the thread is gone (temporary chats vanish; so do deleted
   * ones), in which case the caller falls back to a fresh thread.
   */
  async openThread(url: string): Promise<boolean> {
    const page = this.requirePage();
    try {
      await this.navigate(url);
      await this.waitForAppShell();
    } catch {
      return false;
    }
    // A missing thread redirects back to /app or shows an error; a real
    // one renders its earlier turns.
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const here = page.url().split("?")[0];
      if (!here.includes(url.split("?")[0].replace(/\/$/, ""))) return false;
      if ((await this.countResponses().catch(() => 0)) > 0) {
        this.responseCountBeforeSend = await this.countResponses().catch(() => 0);
        return true;
      }
      await page.waitForTimeout(400);
    }
    return false;
  }

  /** Clicks "Stop" if Gemini is still generating. True if it was. */
  async stopGenerating(): Promise<boolean> {
    const page = this.page;
    if (!page || page.isClosed()) return false;
    const stop = page.locator(`${selectors.stopButton} >> visible=true`).first();
    if (!(await stop.isVisible().catch(() => false))) return false;
    await stop.click({ timeout: 3_000 }).catch(() => undefined);
    await page.waitForTimeout(500);
    return true;
  }

  /** Is the tab, and the browser behind it, still usable? */
  async isAlive(): Promise<boolean> {
    const page = this.page;
    if (!page || page.isClosed()) return false;
    if (this.connection && !this.connection.isConnected()) return false;
    // A cheap round trip: fails if the renderer or the CDP session is gone.
    return page.evaluate(() => true).then(() => true, () => false);
  }

  /** navigator.onLine as the tab sees it. */
  async isOffline(): Promise<boolean> {
    const page = this.page;
    if (!page || page.isClosed()) return false;
    return page.evaluate(() => !navigator.onLine).catch(() => false);
  }

  /** Polls until the tab reports being online again. */
  async waitForOnline(maxMs: number, log: (msg: string) => void): Promise<boolean> {
    const deadline = Date.now() + maxMs;
    let lastNotice = 0;
    while (Date.now() < deadline) {
      if (!(await this.isOffline())) return true;
      const waited = Math.round((deadline - Date.now()) / 1000);
      if (Date.now() - lastNotice > 30_000) {
        lastNotice = Date.now();
        log(`[gemini-code] the browser is offline — waiting for the network (up to ${waited}s more)`);
      }
      await new Promise((r) => setTimeout(r, 2_000));
    }
    return false;
  }

  /**
   * Gets a usable tab back after the current one — or Chrome, or the CDP
   * connection — went away. Tries, in order: a new tab in the still-open
   * browser; a fresh CDP connection to a still-running Chrome; relaunching
   * Chrome. The conversation is gone either way; the loop re-primes from
   * its journal. Never throws.
   */
  async recover(log: (msg: string) => void): Promise<boolean> {
    try {
      // 1. Browser still connected: just need a new tab.
      if (this.context && this.connection?.isConnected()) {
        log("[gemini-code] the Gemini tab was closed — opening a new one");
        this.page = await this.context.newPage();
        this.ownsPage = this.ownsPage; // a worker keeps owning its (new) page
        await this.page.goto(this.homeUrl(), { waitUntil: "domcontentloaded" });
        await this.claimTab(this.page);
        await this.waitForAppShell();
        if (this.temporaryChats) await this.ensureTemporaryChat();
        return true;
      }
      // 2./3. Connection lost: is Chrome still there? If not, launch it.
      const { ensureChromeRunning } = await import("../scripts/openChrome.js");
      log("[gemini-code] lost the connection to Chrome — reconnecting");
      const launched = await ensureChromeRunning(log);
      if (launched) log("[gemini-code] Chrome was gone; relaunched it (you may need to sign in again)");
      await this.attach();
      if (this.temporaryChats) await this.ensureTemporaryChat();
      return true;
    } catch (err) {
      log(`[gemini-code] couldn't recover the browser: ${(err as Error).message.split("\n")[0]}`);
      return false;
    }
  }

  /** Reads the currently selected model from the picker's aria-label. */
  async getCurrentModel(): Promise<string> {
    const page = this.requirePage();
    const label = await page
      .locator(selectors.modePicker)
      .first()
      .getAttribute("aria-label")
      .catch(() => null);
    // Label reads e.g. "Open mode picker, currently Flash Extended".
    this.currentModelLabel = label?.replace(/^.*currently\s*/i, "").trim() || "unknown";
    return this.currentModelLabel;
  }

  private async openModePicker(): Promise<void> {
    const page = this.requirePage();
    await page.locator(`${selectors.modePicker} >> visible=true`).first().click({ timeout: 10_000 });
    // Wait for a VISIBLE item: the DOM can hold menu items from other,
    // closed menus, and waiting on the first one in document order timed
    // out even though the picker was open.
    await page.locator(`${selectors.modeMenuItem} >> visible=true`).first().waitFor({ timeout: 4_000 }).catch(() => {
      throw new Error("Model picker didn't open — recalibrate selectors.modePicker/modeMenuItem.");
    });
  }

  /** Twice, for a submenu and then the menu, so nothing stays open over the UI. */
  private async closeModePicker(): Promise<void> {
    const page = this.requirePage();
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(150);
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(150);
  }

  private readMenuRows(selector: string): Promise<MenuRow[]> {
    return this.requirePage()
      .locator(selector)
      .evaluateAll(
        (elements, lockIcon) =>
          elements
            .filter((el) => el.getBoundingClientRect().width > 0)
            .map((el) => ({
              text: (el as HTMLElement).innerText.trim(),
              testId: el.getAttribute("data-test-id") ?? "",
              selected: el.classList.contains("selected") || el.getAttribute("aria-checked") === "true",
              locked: el.querySelector(lockIcon) !== null,
            })),
        selectors.lockIcon
      );
  }

  /** Opens the Thinking level submenu, if this picker has one. */
  private async openThinkingLevels(): Promise<boolean> {
    const page = this.requirePage();
    const entry = page.locator(`${selectors.thinkingLevelMenu} >> visible=true`).first();
    if (!(await entry.isVisible().catch(() => false))) return false;
    await entry.hover();
    await page.locator(`${selectors.thinkingLevelItem} >> visible=true`).first().waitFor({ timeout: 3_000 });
    return true;
  }

  /**
   * Reads what the account can pick right now, straight from the picker.
   * Google changes these per account and per release, so anything showing a
   * choice of model should use this rather than the MODELS table.
   */
  async listModels(): Promise<ModelMenu> {
    const page = this.requirePage();
    await this.openModePicker();
    try {
      // The menu fills in row by row on a fresh tab: a single read returned
      // "Auto" alone from a menu with three models. Wait for it to settle.
      const deadline = Date.now() + 5_000;
      let models: LiveModel[] = [];
      let unchanged = 0;
      while (unchanged < 2 && Date.now() < deadline) {
        await page.waitForTimeout(250);
        const rows = parseModelRows(await this.readMenuRows(selectors.modeMenuItem));
        unchanged = rows.length && rows.length === models.length ? unchanged + 1 : 0;
        models = rows;
      }
      const thinking = (await this.openThinkingLevels().catch(() => false))
        ? parseThinkingRows(await this.readMenuRows(selectors.thinkingLevelItem))
        : [];
      return { models, thinking, current: await this.getCurrentModel() };
    } finally {
      await this.closeModePicker();
    }
  }

  /**
   * Switches the Gemini model via the picker. `wanted` is a name from the live
   * menu ("3.1 Pro"), or a friendly alias ("fast", "pro", …) from models.ts,
   * which matches entries on keywords rather than exact labels so Google's
   * version bumps ("3.5 Flash" → "3.6 Flash") don't break it.
   *
   * Returns the picker's label afterwards. A model above the account's plan
   * is refused without clicking it: Gemini would answer with an upgrade dialog,
   * and the session would carry on, on a different model than it claimed.
   */
  async setModel(wanted: string): Promise<string> {
    const page = this.requirePage();
    // Already on it: skip the picker. Opening it costs a couple of seconds,
    // and the API server calls this for every fresh request.
    const current = await this.getCurrentModel();
    if (menuRowMatches(wanted, current)) return current;
    await this.openModePicker();
    const items = page.locator(selectors.modeMenuItem);

    // Poll rather than read once: the menu animates in, and on a freshly
    // opened tab every item can still read as invisible on the first pass —
    // which reported "Couldn't find Flash" for a menu that plainly had it.
    const deadline = Date.now() + 5_000;
    let seen: string[] = [];
    while (Date.now() < deadline) {
      const rows = await this.readMenuRows(selectors.modeMenuItem);
      seen = parseModelRows(rows).map((m) => m.name);
      const count = await items.count();
      for (let i = 0; i < count; i++) {
        const item = items.nth(i);
        if (!(await item.isVisible().catch(() => false))) continue;
        const text = (await item.innerText().catch(() => "")).trim();
        if (!menuRowMatches(wanted, text)) continue;

        const name = text.split("\n")[0].trim();
        const locked =
          /upsell/i.test((await item.getAttribute("data-test-id")) ?? "") ||
          (await item.locator(selectors.lockIcon).count()) > 0;
        if (locked) {
          await this.closeModePicker();
          throw new Error(`"${name}" isn't included in your Gemini plan.`);
        }
        await item.click();
        await page.waitForTimeout(800);
        // In case an unmarked row turned out to be an upsell too.
        if (await page.locator(`${selectors.upgradeDialog} >> visible=true`).first().isVisible().catch(() => false)) {
          await this.closeModePicker();
          throw new Error(`"${name}" isn't included in your Gemini plan.`);
        }
        return this.getCurrentModel();
      }
      await page.waitForTimeout(250);
    }

    // Nothing matched — close the menu rather than leaving it open over the UI.
    await this.closeModePicker();
    throw new Error(`Couldn't find "${wanted}" in the model picker. It offers: ${seen.join(", ") || "nothing readable"}.`);
  }

  /** Picks a level from the Thinking level submenu, e.g. "High". */
  async setThinkingLevel(level: string): Promise<void> {
    const page = this.requirePage();
    await this.openModePicker();
    try {
      if (!(await this.openThinkingLevels())) {
        throw new Error("This model picker has no Thinking level menu.");
      }
      const wanted = level.trim().toLowerCase();
      const items = page.locator(`${selectors.thinkingLevelItem} >> visible=true`);
      const count = await items.count();
      for (let i = 0; i < count; i++) {
        const text = (await items.nth(i).innerText().catch(() => "")).trim();
        if (text.split("\n")[0].trim().toLowerCase() === wanted) {
          await items.nth(i).click();
          await page.waitForTimeout(800);
          this.thinkingLevel = wanted;
          return;
        }
      }
      throw new Error(`Couldn't find thinking level "${level}".`);
    } finally {
      await this.closeModePicker();
    }
  }

  /**
   * The picker's entries as this account sees them right now, flattened for
   * the terminal chooser and /models: a new model Google adds is selectable
   * by its label before anyone updates models.ts.
   */
  async listPickerEntries(): Promise<PickerEntry[]> {
    const menu = await this.listModels();
    return menu.models.map((m) => ({ label: m.name, description: m.description, selected: m.selected, locked: m.locked, submenu: false }));
  }

  /**
   * setModel() with fallbacks: an alias whose model isn't in this account's
   * picker (or is locked) degrades along models.ts's chain rather than
   * leaving the tab on whatever it started with. Returns the model chosen.
   */
  async setModelWithFallback(alias: string, opts: { onFallback?: (wanted: string, got: string) => void } = {}): Promise<string> {
    const choice = resolveModel(alias);
    if (!choice) return this.setModel(alias);
    const chain = modelWithFallbacks(choice);
    const errors: string[] = [];
    for (const candidate of chain) {
      try {
        await this.setModel(candidate.aliases[0]);
        if (candidate !== choice) opts.onFallback?.(choice.name, candidate.name);
        return candidate.name;
      } catch (err) {
        errors.push((err as Error).message);
      }
    }
    throw new Error(`${errors[0]}${chain.length > 1 ? ` No fallback (${chain.slice(1).map((m) => m.name).join(", ")}) worked either.` : ""}\nAliases:\n${modelHelp()}`);
  }

  /** The selected Thinking level ("high"…), or undefined when the picker has none. */
  async getThinkingLevel(): Promise<string | undefined> {
    const menu = await this.listModels();
    const level = menu.thinking.find((t) => t.selected)?.name.toLowerCase();
    if (level) this.thinkingLevel = level;
    return level;
  }

  /**
   * Turns "Extended thinking" on or off. It's a toggle stacked on the base
   * model (the picker reads e.g. "Flash Extended"), so we detect the current
   * state from that label and only click when a change is actually needed —
   * clicking blindly would flip it the wrong way half the time.
   */
  async setExtendedThinking(enabled: boolean): Promise<boolean> {
    const page = this.requirePage();
    const isOn = () =>
      EXTENDED_THINKING.labelMarker.test(this.currentModelLabel) || this.thinkingLevel === "high";
    await this.getCurrentModel(); // refresh the cached label
    if (isOn() === enabled) return enabled;

    await this.openModePicker();
    // Pickers with a Thinking level menu have no on/off, so the nearest
    // meaning is the two ends of the scale.
    if (await page.locator(`${selectors.thinkingLevelMenu} >> visible=true`).first().isVisible().catch(() => false)) {
      await this.closeModePicker();
      await this.setThinkingLevel(enabled ? "High" : "Low");
      return enabled;
    }

    const items = page.locator(selectors.modeMenuItem);
    const count = await items.count();
    for (let i = 0; i < count; i++) {
      const item = items.nth(i);
      if (!(await item.isVisible().catch(() => false))) continue;
      if (EXTENDED_THINKING.matches((await item.innerText().catch(() => "")).trim())) {
        await item.click();
        await page.waitForTimeout(800);
        await this.getCurrentModel();
        return isOn();
      }
    }
    await page.keyboard.press("Escape").catch(() => {});
    throw new Error("Couldn't find the Extended thinking toggle in the model picker.");
  }

  /**
   * Closes a plan upsell dialog if one is showing.
   *
   * Clicking a model the account doesn't have opens "Unlock 4 Carbon —
   * Upgrade / Not now". It sits over the page, so the next click (the upload
   * button, say) waits out its timeout and the request fails. Only ever the
   * decline button: this must never press "Upgrade".
   */
  private async dismissUpsell(appearMs = 2_000): Promise<void> {
    const page = this.requirePage();
    const dialog = page.getByRole("dialog").filter({ hasText: /upgrade|unlock/i });
    // After a click the dialog animates in, so give it a moment; otherwise
    // just look (a 0 timeout would mean "wait forever" to Playwright).
    const shown =
      appearMs > 0
        ? await dialog
            .first()
            .waitFor({ state: "visible", timeout: appearMs })
            .then(() => true)
            .catch(() => false)
        : await dialog.first().isVisible().catch(() => false);
    if (!shown) return;
    const decline = dialog.first().getByRole("button", { name: /^(not now|no thanks|maybe later|close|dismiss)$/i });
    if (await decline.count()) await decline.first().click({ timeout: 3_000 }).catch(() => undefined);
    else await page.keyboard.press("Escape").catch(() => undefined);
    await dialog.first().waitFor({ state: "hidden", timeout: 3_000 }).catch(() => undefined);
  }

  /**
   * page.goto() for a tab that may carry the close guard: disarms it first,
   * so our own navigation doesn't raise a "Leave site?" dialog. The init
   * script re-arms it on the new document.
   */
  private async navigate(url: string): Promise<void> {
    const page = this.requirePage();
    await page.evaluate("window.__geminiCodeGuard = false").catch(() => undefined);
    await page.goto(url, { waitUntil: "domcontentloaded" });
  }

  async newConversation(): Promise<void> {
    const page = this.requirePage();
    // Inside a Gem, "New chat" drops back to a plain Gemini thread and the
    // Gem's expertise silently stops applying. Re-open the Gem's own URL
    // instead, which starts a fresh thread that is still in the Gem.
    if (this.gem && !isEnterprise()) {
      await this.navigate(gemChatUrl(this.gem.id));
      await this.waitForAppShell();
      await this.waitForResponsesCleared();
      return;
    }
    // Gemini Enterprise: reopening the organisation's link is the one
    // reliable way to a fresh thread, whatever its sidebar looks like.
    if (isEnterprise()) {
      await this.navigate(appUrl());
      await this.waitForAppShell();
      await this.waitForResponsesCleared();
      return;
    }
    const newChat = page.locator(`${selectors.newChatButton} >> visible=true`).first();
    if (await newChat.isVisible().catch(() => false)) {
      await newChat.click();
    } else {
      // Fallback: a fresh page load starts a fresh thread too.
      await this.navigate(appUrl());
      await this.waitForAppShell();
    }
    await this.waitForResponsesCleared();
    if (this.temporaryChats) await this.ensureTemporaryChat();
  }

  /**
   * Waits for the previous thread's responses to actually leave the DOM
   * after starting a new chat. Without this there's a race: the old
   * responses linger for a moment, get captured as the "before" count on
   * the next send, and since the fresh thread's first response makes the
   * count 1 (not >2), waitForNewResponse() could never be satisfied and
   * the send appeared to hang.
   */
  private async waitForResponsesCleared(timeoutMs = 15_000): Promise<void> {
    const page = this.requirePage();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await this.countResponses().catch(() => 0)) === 0) return;
      await page.waitForTimeout(200);
    }
    // Not fatal — sendPrompt re-reads the baseline anyway, so a thread that
    // never clears just means we continue in the existing conversation.
  }

  /**
   * Types a prompt and sends it, optionally with a file attached.
   *
   * Sends with Enter rather than clicking the send button: that button's
   * aria-label and visibility change between turns (absent while the
   * composer is empty, swapped for the stop button mid-generation), which
   * made a button-click strategy time out on the second send of a session.
   * The button stays as a fallback for UIs//states where Enter inserts a
   * newline instead of submitting.
   */
  async sendPrompt(text: string, opts: { attachFile?: string | string[] } = {}): Promise<void> {
    const page = this.requirePage();

    // Snapshot how many responses exist BEFORE sending. waitForResponseComplete()
    // uses this to wait for a genuinely NEW response rather than re-reading the
    // previous turn — without it the loop re-parsed the last turn's tool call and
    // executed it a second time ("it's sending multiple times").
    this.responseCountBeforeSend = await this.countResponses();

    // An upsell left open over the page would swallow every click below.
    await this.dismissUpsell(0);

    // A previous reply that is still streaming (or a worker's reply the
    // loop read early) turns the send button into "Stop", and nothing we
    // type can be submitted until it finishes.
    await page
      .locator(`${selectors.stopButton} >> visible=true`)
      .first()
      .waitFor({ state: "hidden", timeout: 120_000 })
      .catch(() => undefined);

    // Visible only: the page carries a second, hidden contenteditable, and on
    // a freshly opened tab it can come first in the DOM — clicking it waited
    // out the full 30s timeout and failed the request.
    const box = page.locator(`${selectors.composerInput} >> visible=true`).first();
    await box.click();

    // Clear any leftover draft. Select-all + Backspace is more reliable than
    // fill("") on a rich-text contenteditable, which can silently no-op.
    await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
    await page.keyboard.press("Backspace");

    const attachments = opts.attachFile
      ? Array.isArray(opts.attachFile)
        ? opts.attachFile
        : [opts.attachFile]
      : [];
    for (const file of attachments) {
      await this.attachFile(file);
    }

    // Guard: a message that STARTS with a ``` fence flips the composer into
    // code-block mode, where Enter inserts a newline instead of submitting
    // and the send button can't rescue it — the message just never sends.
    // Verified against the live UI. A leading plain-text line avoids it.
    const toType = text.startsWith("```") ? `.\n${text}` : text;

    // fill(), not keyboard typing.
    //
    // Gemini's composer is a Quill editor, and in the current UI text put
    // there by synthetic key events — insertText OR key-by-key typing —
    // lands in the DOM without the editor's own model ever updating. The
    // text is visibly sitting in the box, the send button is enabled, and
    // neither Enter nor clicking it does anything, because as far as the app
    // is concerned the composer is empty. That is what "tool calls stopped
    // working" looked like from outside: prompts that never sent.
    //
    // fill() sets the value and dispatches the input event the editor
    // listens for, so the app sees the text. Measured against the live UI:
    // insertText and type() both failed to send, fill() sent every time.
    // Newlines are safe here — fill presses no keys, so a multi-line prompt
    // cannot submit itself early.
    try {
      await box.fill(toType);
    } catch {
      // Older/other composer markup may not be fillable; the key path was
      // right for it, so keep it as a fallback rather than failing here.
      await page.keyboard.insertText(toType);
    }

    // Make sure the text actually landed before trying to submit — if the
    // composer is empty, Enter does nothing and we'd hang waiting forever.
    if (!(await this.composerHasText(10_000))) {
      throw new Error(
        "Typed the prompt but the composer stayed empty — selectors.composerInput is " +
          "probably matching the wrong element. Recalibrate it (see README step 2)."
      );
    }

    // Submit. Enter works for most messages; long/multi-line ones often need
    // the button instead. The composer clearing is the reliable "it sent"
    // signal (immediate), unlike waiting for a response (slow).
    //
    // Deliberately re-checks rather than trusting a single sample: the
    // composer can read as momentarily empty right after Enter even when the
    // message did NOT send, which previously made this skip the fallback
    // click and then hang forever waiting for a reply that never came.
    // Alternate Enter and the send button a few times rather than trying each
    // once. Right after a new chat the composer is on screen and filled while
    // Angular is still wiring it up, so the first Enter AND the first click can
    // both land on nothing — a one-shot attempt reported "couldn't submit" for
    // a page that worked a second later. Reproduced in the e2e suite.
    for (let attempt = 0; attempt < 3; attempt++) {
      await page.keyboard.press("Enter").catch(() => undefined);
      if (await this.sendLanded(2_500)) return;

      await page
        .locator(`${selectors.sendButton} >> visible=true`)
        .first()
        .click({ timeout: 5_000 })
        .catch(() => undefined);
      if (await this.sendLanded(5_000)) return;

      // Put the caret back: a failed click can move focus off the composer,
      // and the next Enter would then go nowhere.
      await box.click().catch(() => undefined);
    }

    throw new Error(
      "Typed the prompt but couldn't submit it — neither Enter nor the send button cleared " +
        `the composer. ${await this.diagnoseSendFailure()}`
    );
  }

  /**
   * Says WHY a send didn't go through, from what's actually on the page, and
   * saves a screenshot — a bare "couldn't submit" gave nothing to act on
   * when it happened in a live run with the tab already closed.
   */
  private async diagnoseSendFailure(): Promise<string> {
    const page = this.requirePage();
    const facts: string[] = [];
    try {
      if (await page.locator(`${selectors.stopButton} >> visible=true`).count()) {
        facts.push("Gemini is still generating the previous reply (the Stop button is showing).");
      }
      const send = page.locator(`${selectors.sendButton} >> visible=true`).first();
      if (!(await send.count())) facts.push("No send button is visible.");
      else if (await send.isDisabled().catch(() => false)) facts.push("The send button is disabled.");

      const notices = await page.evaluate(`(() => {
        const sel = '[role="alert"], [role="status"], [aria-live="assertive"], snack-bar-container, ' +
          '.mat-mdc-snack-bar-container, [class*="snackbar" i], [class*="banner" i], [class*="warning" i]';
        const seen = new Set();
        for (const el of document.querySelectorAll(sel)) {
          const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
          const r = el.getBoundingClientRect();
          if (t && t.length < 300 && r.width > 0 && r.height > 0) seen.add(t);
        }
        return [...seen].slice(0, 5);
      })()`) as string[];
      if (notices.length) facts.push(`On-page notice: ${notices.map((n) => `"${n}"`).join("; ")}.`);
    } catch {
      // Diagnosis is best-effort; never mask the original failure.
    }

    try {
      const dir = path.join(homedir(), ".gemini-code", "logs");
      mkdirSync(dir, { recursive: true });
      const shot = path.join(dir, `send-failure-${Date.now()}.png`);
      await page.screenshot({ path: shot });
      facts.push(`Screenshot: ${shot}`);
    } catch {
      // ditto
    }

    if (!facts.some((f) => !f.startsWith("Screenshot"))) {
      facts.unshift(
        "Nothing on the page explains it. If the message starts with a ``` fence the composer enters " +
          "code-block mode and refuses to send; otherwise recalibrate selectors.sendButton (README step 2)."
      );
    }
    return facts.join(" ");
  }

  /** True once the composer holds non-empty text (i.e. our typing landed). */
  private async composerHasText(timeoutMs: number): Promise<boolean> {
    return this.pollComposer(timeoutMs, (text) => text.length > 0);
  }

  /** True once the composer is empty again — the immediate signal that a send went through. */
  private async composerCleared(timeoutMs: number): Promise<boolean> {
    return this.pollComposer(timeoutMs, (text) => text.length === 0);
  }

  /**
   * True once the message is gone from the composer OR a new response has
   * appeared. The second half matters when retrying: a send can go through
   * while we are still polling, and without this the retry would type the
   * same message into an empty composer and send it twice.
   */
  private async sendLanded(timeoutMs: number): Promise<boolean> {
    if (await this.composerCleared(timeoutMs)) return true;
    return (await this.countResponses().catch(() => 0)) > this.responseCountBeforeSend;
  }

  private async pollComposer(timeoutMs: number, predicate: (text: string) => boolean): Promise<boolean> {
    const page = this.requirePage();
    // `>> visible=true` matters: the page carries a second, hidden
    // contenteditable whose empty text would otherwise be read as "cleared".
    const box = page.locator(`${selectors.composerInput} >> visible=true`).first();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const text = await box.innerText().catch(() => "");
      if (predicate(text.trim())) return true;
      await page.waitForTimeout(200);
    }
    return false;
  }

  /**
   * Attaches a local file to the composer.
   *
   * Gemini creates its <input type="file"> elements only when the
   * "Upload & tools" menu is opened — before that there are zero in the DOM,
   * so calling setInputFiles() straight away just times out. So: open the
   * menu, then either intercept the file chooser (preferred, works no matter
   * how the input is created) or fall back to the input that now exists.
   */
  private async attachFile(filePath: string): Promise<void> {
    const page = this.requirePage();
    const chipsBefore = await page.locator(selectors.attachmentChip).count().catch(() => 0);

    await page.locator(`${selectors.uploadButton} >> visible=true`).first().click({ timeout: 10_000 });

    const uploadItem = page
      .locator(selectors.modeMenuItem)
      .filter({ hasText: selectors.uploadFilesText })
      .first();

    try {
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser", { timeout: 10_000 }),
        uploadItem.click({ timeout: 10_000 }),
      ]);
      await chooser.setFiles(filePath);
    } catch {
      // The menu is open now, so the inputs exist even if the chooser
      // event didn't fire (e.g. the item was already wired to an input).
      await page.locator(selectors.fileInput).first().setInputFiles(filePath, { timeout: 10_000 });
    }

    await this.waitForAttachmentReady(path.basename(filePath), chipsBefore);
  }

  /**
   * Waits for the uploaded file to show up as an attachment chip. Sending
   * while the upload is still in flight silently drops the attachment, and
   * upload time scales with file size, so a fixed sleep isn't good enough.
   */
  private async waitForAttachmentReady(
    fileName: string,
    chipsBefore: number,
    timeoutMs = TIMEOUTS.attachment
  ): Promise<void> {
    const page = this.requirePage();
    const deadline = Date.now() + timeoutMs;
    // Primary signal: one more attachment chip than before. Counting works
    // for images (which render as a bare thumbnail with no filename) as well
    // as documents. Filename text is kept only as a secondary signal, and
    // matched on a short slice because long names get ellipsized.
    const stem = fileName.replace(/\.[^.]+$/, "").slice(0, 12);

    // The filename is evidence of THIS upload only if it wasn't already on
    // the page. getByText searches the whole document, including the thread
    // above the composer — and every tool result that attached a file left
    // its name in that thread ("...ATTACHED to this message as
    // run_bash-output.txt"). run_bash reuses one fixed filename, so from the
    // SECOND oversized command output onwards the old message matched and a
    // failed upload was reported ready. The prompt then went out claiming an
    // attachment that wasn't there, Gemini answered that it couldn't see any
    // output, and the loop burned its turns re-asking until it hit the cap.
    //
    // So compare counts rather than "is one visible": a genuinely new
    // occurrence still registers, while pre-existing history does not.
    const stemsBefore = await this.countText(stem);
    while (Date.now() < deadline) {
      const chips = await page.locator(selectors.attachmentChip).count().catch(() => 0);
      const seen = chips > chipsBefore || (await this.countText(stem)) > stemsBefore;
      if (seen) {
        // Chip is present; give the upload a beat to finish processing.
        await page.waitForTimeout(1_500);
        return;
      }
      await page.waitForTimeout(300);
    }
    throw new Error(
      `Uploaded "${fileName}" but no attachment chip appeared within ${timeoutMs / 1000}s — ` +
        `the upload may have failed or selectors may need recalibrating.`
    );
  }

  /** How many times a piece of text appears on the page (0 if the lookup fails). */
  private async countText(text: string): Promise<number> {
    const page = this.requirePage();
    return page.getByText(text, { exact: false }).count().catch(() => 0);
  }

  private async countResponses(): Promise<number> {
    const page = this.requirePage();
    return page.locator(selectors.responseContainer).count();
  }

  /** Polls until a response newer than the one present at send time appears. */
  private async waitForNewResponse(timeoutMs: number): Promise<void> {
    const page = this.requirePage();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await this.countResponses().catch(() => 0)) > this.responseCountBeforeSend) return;
      await page.waitForTimeout(250);
    }
    throw new Error(
      "Sent the prompt but no new response ever appeared. Either the send didn't go through, " +
        "or selectors.responseContainer no longer matches (see README step 2)."
    );
  }

  /**
   * Waits for generation to finish. Primary signal: the "stop generating"
   * button disappears. Fallback: the response text stops changing for a
   * debounce window, in case the stop-button selector drifts out of date.
   */
  async waitForResponseComplete(opts: { timeoutMs?: number; debounceMs?: number } = {}): Promise<void> {
    const page = this.requirePage();
    const timeoutMs = opts.timeoutMs ?? TIMEOUTS.response;
    const debounceMs = opts.debounceMs ?? 1_500;
    const stop = page.locator(`${selectors.stopButton} >> visible=true`).first();

    // First wait for a genuinely NEW response to appear. Without this the
    // stability poll can immediately "stabilize" on the PREVIOUS turn's
    // text (it's already static), so we'd parse the old reply, re-run its
    // tool call, and send again — the duplicate-send bug.
    await this.waitForNewResponse(timeoutMs);

    // BOTH signals, not a race. Measured live: the stop button disappears
    // about a second before the rendered text stops growing, so returning
    // on the button alone handed the agent a reply cut off mid-sentence.
    // And an absent button counts as "hidden", so if the selector ever
    // drifts the button alone would return the instant streaming starts.
    // Text stability is the backstop for that; the button keeps us waiting
    // through a long pause in the stream (a thinking phase, say).
    const deadline = Date.now() + timeoutMs;
    let lastText = "";
    let stableSince = Date.now();
    while (Date.now() < deadline) {
      const text = await this.peekLastResponseText().catch(() => "");
      if (text !== lastText) {
        lastText = text;
        stableSince = Date.now();
      }
      const generating = await stop.isVisible().catch(() => false);
      if (!generating && text && Date.now() - stableSince >= debounceMs) return;
      await page.waitForTimeout(250);
    }
    throw new Error(`Gemini was still generating after ${Math.round(timeoutMs / 1000)}s.`);
  }

  /**
   * The latest response as markdown — fences, headings, lists and tables
   * rebuilt from the rendered HTML (see markdown.ts). What an API client
   * expects back; the agent keeps using getLastResponse().
   */
  async getLastResponseMarkdown(): Promise<string> {
    const page = this.requirePage();
    const script =
      `(() => {` +
      `  const all = document.querySelectorAll(${JSON.stringify(selectors.responseContainer)});` +
      `  const last = all[all.length - 1];` +
      `  if (!last) return "";` +
      `  const root = last.querySelector(".markdown") || last;` +
      `  return (${HTML_TO_MARKDOWN})(root);` +
      `})()`;
    return ((await page.evaluate(script)) as string) ?? "";
  }

  /**
   * Waits for the reply like waitForResponseComplete(), calling `onMarkdown`
   * with the reply so far every few hundred ms — for streaming it to a
   * client while Gemini is still writing it.
   */
  async streamResponse(
    onMarkdown: (markdown: string) => void,
    opts: { timeoutMs?: number; intervalMs?: number } = {}
  ): Promise<void> {
    const page = this.requirePage();
    let done = false;
    const completion = this.waitForResponseComplete({ timeoutMs: opts.timeoutMs }).finally(() => {
      done = true;
    });
    while (!done) {
      // Only read once the NEW reply exists, or we'd stream the previous one.
      if ((await this.countResponses().catch(() => 0)) > this.responseCountBeforeSend) {
        const md = await this.getLastResponseMarkdown().catch(() => "");
        if (md) onMarkdown(md);
      }
      await page.waitForTimeout(opts.intervalMs ?? 300);
    }
    await completion;
  }

  /**
   * Cheap text-only peek at the latest response, used only for the
   * generation-in-progress stability poll — code blocks aren't needed
   * there, so skip that extra work on every 250ms tick.
   */
  private async peekLastResponseText(): Promise<string> {
    const page = this.requirePage();
    const responses = page.locator(selectors.responseContainer);
    const count = await responses.count();
    if (count === 0) return "";
    return (await responses.nth(count - 1).innerText()).trim();
  }

  /**
   * Reads the most recent model response: the full rendered text, plus the
   * text content of any rendered code blocks inside it, extracted
   * separately. See GeminiResponse's doc comment for why the split matters.
   */
  async getLastResponse(): Promise<GeminiResponse> {
    const page = this.requirePage();
    const responses = page.locator(selectors.responseContainer);
    const count = await responses.count();
    if (count === 0) return { text: "", codeBlocks: [] };

    const last = responses.nth(count - 1);
    const text = (await last.innerText()).trim();
    const codeBlocks = (await last.locator(selectors.codeBlock).allInnerTexts()).map((s) => s.trim());
    return { text, codeBlocks };
  }

  /**
   * Opens a NEW Gemini tab in the same browser window and returns a driver
   * bound to it — one worker, one tab, one independent conversation thread.
   *
   * Threads are the unit of isolation here: Gemini's own UI keeps history
   * per thread, so parallel workers can't contaminate each other's context
   * the way they would if they shared one tab.
   */
  /**
   * Brands a tab so the user can tell at a glance that the agent owns it.
   *
   * Chrome tab *groups* would be the ideal fit here, but they're only
   * reachable through the `chrome.tabGroups` extension API — the DevTools
   * Protocol exposes nothing for them (verified against this Chrome's own
   * /json/protocol), so Playwright can't create one. This is the next best
   * thing: a pinned title, a distinct favicon, and optionally a close guard.
   *
   * The title/favicon are re-applied on an interval because Gemini is an SPA
   * that rewrites document.title as the conversation changes — setting it
   * once would last only until the next render.
   */
  async markTab(label: string, opts: { guardClose?: boolean } = {}): Promise<void> {
    const page = this.requirePage();

    // Built as a STRING, not a function reference, on purpose. tsx/esbuild
    // compiles local functions with a `keepNames` helper, so serializing one
    // into the page fails with "ReferenceError: __name is not defined" —
    // the helper exists in Node, not in the browser. A plain string has no
    // such dependency.
    const script = `(() => {
      const label = ${JSON.stringify(label)};
      const guardClose = ${JSON.stringify(opts.guardClose ?? false)};
      const favicon = "data:image/svg+xml," + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">' +
        '<rect width="16" height="16" rx="3" fill="#7c3aed"/>' +
        '<text x="8" y="12" font-size="11" text-anchor="middle" fill="#fff">g</text></svg>'
      );

      function tick() {
        try {
          // Re-applied on an interval: Gemini is an SPA that rewrites
          // document.title as the conversation changes, so setting it once
          // would last only until the next render.
          if (document.title !== label) document.title = label;
          if (!document.head) return;
          let link = document.querySelector("link[data-gemini-code]");
          if (!link) {
            document.querySelectorAll("link[rel*='icon']").forEach(function (el) { el.remove(); });
            link = document.createElement("link");
            link.rel = "icon";
            link.setAttribute("data-gemini-code", "1");
            document.head.appendChild(link);
          }
          if (link.href !== favicon) link.href = favicon;
        } catch (e) { /* document not ready yet */ }
      }

      if (!window.__geminiCodeBranded) {
        window.__geminiCodeBranded = true;
        tick();
        setInterval(tick, 1000);
        if (guardClose) {
          // Makes Chrome ask "Leave site?" if the user closes this tab by
          // hand. Our own page.close() does NOT run beforeunload, so agent
          // cleanup is unaffected.
          window.addEventListener("beforeunload", function (e) {
            // navigate() switches this off for our OWN navigations — the
            // guard is for a person closing the tab by accident, and firing
            // it on a programmatic reload raised a dialog that every
            // attached gemini-code process then raced to answer.
            if (window.__geminiCodeGuard === false) return;
            e.preventDefault();
            e.returnValue = "";
          });
        }
      }
    })()`;

    // addInitScript covers future navigations; evaluate covers the page as
    // it stands right now. Branding is cosmetic, so a failure must never
    // break a task — but it does get reported, because silently swallowing
    // it once hid a real bug here for a whole debugging pass.
    try {
      await page.addInitScript({ content: script });
      await page.evaluate(script);
    } catch (err) {
      console.error(`[gemini-code] couldn't brand tab "${label}": ${(err as Error).message.split("\n")[0]}`);
    }
  }

  async spawnTab(label?: string): Promise<GeminiDriver> {
    const context = this.context;
    if (!context) throw new Error("Cannot spawn a tab before attach()/launch().");

    const page = await context.newPage();
    // Same rule as spawnGemTab: a worker tab that fails to come up is closed,
    // not left behind for the user to find.
    try {
      // Workers open inside the same Gem as the parent, or its expertise would
      // apply to the planning tab and not to the tabs doing the work.
      await page.goto(this.homeUrl(), { waitUntil: "domcontentloaded" });

      const child = new GeminiDriver();
      child.context = context;
      child.page = page;
      child.gem = this.gem;
      child.ownsBrowser = false;
      // We created this page, so this child closes the page — but never the
      // shared browser or the CDP connection the parent owns.
      child.ownsPage = true;
      await child.waitForAppShell();
      await child.claimTab(page);
      // Brand worker tabs with a close guard: these are the ones a user is
      // most likely to shut by accident mid-task, since they appear
      // unannounced while the agent is working.
      await child.markTab(`🤖 gemini-code · ${label ?? "worker"}`, { guardClose: true });
      // A worker meant to be in a Gem that landed outside it would quietly
      // work without the Gem's expertise — and without the Gem rules in its
      // primer matching where it really is.
      if (this.gem && !page.url().includes(`/gem/${this.gem.id}`)) {
        throw new Error(`Opened a worker tab for Gem "${this.gem.name}" but landed on ${page.url()}.`);
      }
      return child;
    } catch (err) {
      await page.close().catch(() => undefined);
      throw err;
    }
  }

  /**
   * Opens a URL in a throwaway tab of the SAME browser and screenshots it.
   *
   * Same browser on purpose: it means a local dev server behind a login, or
   * anything else you're already authenticated to, renders exactly as you
   * see it. That also means the page is loaded WITH your session cookies,
   * which is why the tool wrapping this asks for confirmation and shows the
   * URL — see tools/screenshot.ts.
   */
  async screenshotPage(
    url: string,
    outPath: string,
    opts: { fullPage?: boolean; selector?: string; viewport?: { width: number; height: number } } = {}
  ): Promise<{ title: string; url: string }> {
    const context = this.context;
    if (!context) throw new Error("Cannot screenshot before attach()/launch().");

    const page = await context.newPage();
    try {
      if (opts.viewport) await page.setViewportSize(opts.viewport);
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      // Give client-rendered pages a moment to actually paint something.
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
      await page.waitForTimeout(800);

      if (opts.selector) {
        const target = page.locator(opts.selector).first();
        await target.waitFor({ timeout: 15_000 });
        await target.screenshot({ path: outPath });
      } else {
        await page.screenshot({ path: outPath, fullPage: opts.fullPage ?? false });
      }
      return { title: await page.title().catch(() => ""), url: page.url() };
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  /**
   * Loads a page in a throwaway tab and extracts what a reader would see.
   *
   * The difference from a plain HTTP fetch is JavaScript: docs sites, SPAs
   * and dashboards serve an empty shell to curl, so fetch_url returns
   * markup with no content in it. Rendering first is the only way to read
   * them.
   */
  async readPageText(
    url: string,
    opts: { selector?: string; clickSelector?: string; includeLinks?: boolean; waitMs?: number } = {}
  ): Promise<{ title: string; url: string; text: string; links: string[] }> {
    const context = this.context;
    if (!context) throw new Error("Cannot browse before attach()/launch().");

    const page = await context.newPage();
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);

      if (opts.clickSelector) {
        await page
          .locator(opts.clickSelector)
          .first()
          .click({ timeout: 10_000 })
          .catch(() => undefined);
        await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
      }
      await page.waitForTimeout(opts.waitMs ?? 600);

      const scope = opts.selector ? page.locator(opts.selector).first() : undefined;
      if (scope) await scope.waitFor({ timeout: 15_000 });

      // Prefer the semantic content region: it strips nav, cookie bars and
      // footers that otherwise dominate the extraction.
      const text = scope
        ? await scope.innerText()
        : await page.evaluate(() => {
            const main = document.querySelector("main, article, [role='main']");
            return ((main as HTMLElement) ?? document.body).innerText;
          });

      const links = opts.includeLinks
        ? await page.evaluate(() =>
            Array.from(document.querySelectorAll("a[href]"))
              .map((a) => `${(a as HTMLElement).innerText.trim().slice(0, 80)} -> ${(a as HTMLAnchorElement).href}`)
              .filter((l) => !l.startsWith(" ->"))
              .slice(0, 120)
          )
        : [];

      return { title: await page.title().catch(() => ""), url: page.url(), text: text.trim(), links };
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  /**
   * Renders a page to PDF in a throwaway tab.
   *
   * Better than a screenshot for anything long: a full-page PNG of a docs
   * page is an enormous unreadable strip, whereas a PDF keeps the text
   * selectable, paginated and small — and Gemini reads PDFs natively.
   *
   * Playwright documents page.pdf() as headless-only, but it works fine
   * against this attached headed Chrome (verified, as does the underlying
   * CDP Page.printToPDF).
   */
  async printPageToPdf(
    url: string,
    outPath: string,
    opts: { screenMedia?: boolean } = {}
  ): Promise<{ title: string; url: string }> {
    const context = this.context;
    if (!context) throw new Error("Cannot print before attach()/launch().");

    const page = await context.newPage();
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
      // Screen media by default: print stylesheets often strip the very
      // layout you're trying to show the model.
      if (opts.screenMedia !== false) await page.emulateMedia({ media: "screen" });
      await page.waitForTimeout(600);
      await page.pdf({ path: outPath, printBackground: true, format: "A4" });
      return { title: await page.title().catch(() => ""), url: page.url() };
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  /** The shared browser context, for features that manage their own tabs. */
  browserContext(): BrowserContext {
    if (!this.context) throw new Error("Browser not started — call attach()/launch() first.");
    return this.context;
  }

  async close(): Promise<void> {
    if (this.ownsPage) {
      // A spawned worker tab: close just our own page.
      await this.page?.close().catch(() => {});
      return;
    }
    if (this.ownsBrowser) {
      // We launched it, so we close it.
      await this.context?.close();
      return;
    }
    // After attach(), the browser is the user's own long-lived window —
    // closing it would kill it out from under them. Drop only the CDP
    // connection: for a connectOverCDP browser, close() disconnects the
    // client and leaves the real browser running. This is also required
    // for the process to exit at all — an open connection keeps Node's
    // event loop alive.
    await this.connection?.close().catch(() => {});
  }

  private requirePage(): Page {
    if (!this.page) throw new Error("GeminiDriver.launch() must be called first.");
    return this.page;
  }
}
