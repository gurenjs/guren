import { isAbsolute, resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";
import { ensureErrorStackTracePolyfill } from "../../support/error-polyfill";
import { parseImportMap } from "../../support/import-map";
import { DEFAULT_DEV_STYLES_ENTRY } from "../../support/inertia-defaults";
import type { ContainerLike } from "../../container/types";
import { resolveOptional } from "../../container/resolve-optional";
import { warnDeprecatedSetter } from "../../support/deprecate";
import { INITIAL_PAGE_SELECTOR, initialPageElement } from "./initial-page";
import { readPartialReload, resolveInertiaProps, type LivePropEntry } from "./props";
import { withDefaultHeaders } from "../../support/default-headers";
import { modulePreloadUrls, preloadManifest } from "./module-preload";

ensureErrorStackTracePolyfill();

/**
 * Per-response form of {@link InertiaDocumentOptions}, already resolved to
 * strings. Each field overrides the app-wide
 * `createApp({ inertia: { document } })` default.
 */
type InertiaDocumentOverrides = {
  readonly [K in keyof InertiaDocumentOptions]?: string;
};

export interface InertiaOptions extends InertiaDocumentOverrides {
  /**
   * Where `inertia.document` and `inertia.ssrRenderer` are read from
   * (`createApp({ inertia })`, RFC 0023 §1); `Controller.inertia()` passes its
   * app's. The process-wide setters are the fallback.
   */
  container?: ContainerLike;
  readonly url?: string;
  readonly version?: string;
  readonly status?: number;
  readonly headers?: HeadersInit;
  readonly request?: Request;
  readonly title?: string;
  /** Value for the root `<html lang>` attribute. Defaults to "en". */
  readonly lang?: string;
  readonly entry?: string;
  readonly importMap?: Record<string, string>;
  readonly styles?: string[];
  readonly ssr?: InertiaSsrOptions;
}

export interface InertiaPagePayload {
  component: string;
  props: Record<string, unknown>;
  url: string;
  version?: string;
  /** Deferred prop keys by group, announced on a full visit and fetched by the client per group. */
  deferredProps?: Record<string, string[]>;
  /** Live prop listeners by key (RFC 0037): every live prop on a full visit, the resolved ones on a partial reload. */
  liveProps?: Record<string, LivePropEntry>;
}

export interface InertiaSsrContext {
  page: InertiaPagePayload;
  request?: Request;
  manifest?: string;
}

export interface InertiaSsrResult {
  head: string[];
  body: string;
  /**
   * True when `body` already carries the page in its `data-page` element, as
   * Inertia's own `createInertiaApp` writes it. Unset, the engine appends its
   * element after the body: a second copy, never a document without a payload.
   */
  pageEmbedded?: boolean;
}

export type InertiaSsrRenderer = (
  context: InertiaSsrContext
) => Promise<InertiaSsrResult> | InertiaSsrResult;

export interface InertiaSsrOptions {
  enabled?: boolean;
  entry?: string;
  manifest?: string;
  render?: InertiaSsrRenderer;
}

export interface InertiaDocumentContext {
  /** Page component being rendered, e.g. `"Docs/Show"`. */
  readonly component: string;
}

type InertiaDocumentValue =
  | string
  | ((context: InertiaDocumentContext) => string | undefined);

export interface InertiaDocumentOptions {
  /** Class for the root `<body>`; a function varies it per page component. */
  readonly bodyClass?: InertiaDocumentValue;
  /**
   * CSS inlined into `<head>` ahead of the stylesheet links. Keep it to the few
   * declarations that decide the first paint; the main stylesheet wins later.
   */
  readonly criticalCss?: InertiaDocumentValue;
  /**
   * Body of a blocking inline `<script>` run before the first paint — theme
   * prepaint logic reading `localStorage` or `matchMedia` before hydration.
   */
  readonly prepaintScript?: InertiaDocumentValue;
  /**
   * Raw markup inlined into `<head>`, ahead of the critical CSS. Unescaped —
   * the app author owns this string. For static site-wide tags like favicons.
   */
  readonly head?: InertiaDocumentValue;
}

let documentOptions: InertiaDocumentOptions | undefined;

/**
 * Register app-wide document defaults for server-rendered Inertia responses.
 * Process-wide, not request-scoped: calling it mid-flight leaks the policy into
 * in-flight requests — use the {@link InertiaOptions} fields per response.
 * Values are emitted verbatim, so never pass user input. `undefined` clears.
 *
 * @deprecated since 2.23.0, removed in 3.0.0 (RFC 0023). Pass
 * `createApp({ inertia: { document } })`, which binds it on the app rather than
 * the process. The slot stays the engine's second read.
 */
export function setInertiaDocument(
  options: InertiaDocumentOptions | undefined
): void {
  warnDeprecatedSetter("setInertiaDocument");
  documentOptions = options;
}

let defaultSsrRenderer: InertiaSsrRenderer | undefined;

/**
 * Register a process-wide default SSR renderer, for adapters whose bundler
 * cannot resolve a runtime path (Workers has no filesystem for
 * `GUREN_INERTIA_SSR_ENTRY`'s dynamic import). Per-call `ssr.render` still
 * wins; `undefined` clears (test isolation).
 *
 * @deprecated since 2.23.0, removed in 3.0.0 (RFC 0023). Pass
 * `createApp({ inertia: { ssrRenderer } })`, or bind `inertia.ssrRenderer` on
 * the app when the renderer only exists after `createApp()` has run.
 */
export function setInertiaSsrRenderer(
  renderer: InertiaSsrRenderer | undefined
): void {
  warnDeprecatedSetter("setInertiaSsrRenderer");
  defaultSsrRenderer = renderer;
}

const DEFAULT_TITLE = "Guren";
// Dev-only fallback used when serving unbundled sources; production builds
// bundle React into the Vite assets and must not pull esm.sh dev builds.
const DEV_FALLBACK_IMPORT_MAP: Record<string, string> = {
  react: "https://esm.sh/react@19.0.0?dev",
  "react/jsx-runtime": "https://esm.sh/react@19.0.0/jsx-runtime?dev",
  "react/jsx-dev-runtime": "https://esm.sh/react@19.0.0/jsx-dev-runtime?dev",
  "react-dom/client": "https://esm.sh/react-dom@19.0.0/client?dev",
  "@guren/inertia-client": "/vendor/inertia-client.tsx",
  "@inertiajs/react":
    "https://esm.sh/@inertiajs/react@2.2.15?dev&external=react,react-dom/client",
};

export async function inertia(
  component: string,
  props: Record<string, unknown>,
  options: InertiaOptions = {}
): Promise<Response> {
  const { response } = await renderInertia(component, props, options);
  return response;
}

export interface InertiaRenderResult {
  readonly response: Response;
  /** The page the response carries; absent on a 409 version-mismatch, which renders none. */
  readonly page?: InertiaPagePayload;
}

/**
 * The page body varies on the partial-reload headers as well as on
 * `X-Inertia`: a shared cache keyed on the URL alone would hand a narrowed
 * partial response to the next full visit.
 */
export const INERTIA_VARY =
  "Accept, X-Inertia, X-Inertia-Partial-Component, X-Inertia-Partial-Data, X-Inertia-Partial-Except";

/**
 * Adds each {@link INERTIA_VARY} token the response's `Vary` does not list yet, so a
 * caller's own `Vary` extends the engine's rather than replacing it. `*` already
 * varies on everything and is left alone.
 */
export function mergeInertiaVary(headers: Headers): Headers {
  const current = headers.get("Vary")?.trim() ?? "";
  const listed = current
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  if (listed.includes("*")) {
    return headers;
  }
  const missing = INERTIA_VARY.split(", ").filter(
    (token) => !listed.includes(token.toLowerCase())
  );
  if (missing.length > 0) {
    headers.set("Vary", [...(current ? [current] : []), ...missing].join(", "));
  }
  return headers;
}

/**
 * {@link inertia} plus the page it sent, for a caller that records the props
 * actually resolved (`Controller.inertia()`'s response marker). The version
 * check runs before any prop resolves: a 409 must not run a lazy prop's query.
 */
export async function renderInertia(
  component: string,
  props: Record<string, unknown>,
  options: InertiaOptions = {}
): Promise<InertiaRenderResult> {
  const resolvedVersion =
    options.version ?? process.env.GUREN_INERTIA_VERSION ?? undefined;

  const request = options.request;
  const isInertiaVisit = Boolean(request?.headers.get("X-Inertia"));
  const prefersJson = request ? acceptsJson(request) : false;
  const versionHeader: Record<string, string> = resolvedVersion
    ? { "X-Inertia-Version": resolvedVersion }
    : {};

  if (
    request &&
    resolvedVersion &&
    isInertiaVisit &&
    request.method === "GET"
  ) {
    const clientVersion = request.headers.get("X-Inertia-Version");
    if (clientVersion !== resolvedVersion) {
      return {
        response: new Response(null, {
          status: 409,
          headers: {
            "X-Inertia-Location": options.url ?? request.url,
            Vary: "Accept",
          },
        }),
      };
    }
  }

  const page = await buildInertiaPage(component, props, {
    url: options.url,
    version: resolvedVersion,
    request,
  });
  const wantsJson = isInertiaVisit || prefersJson;
  const body = wantsJson ? serializePage(page) : await renderDocument(page, options);

  return {
    page,
    response: new Response(body, {
      status: options.status ?? 200,
      headers: mergeInertiaVary(
        withDefaultHeaders(options.headers, {
          "Content-Type": wantsJson
            ? "application/json; charset=utf-8"
            : "text/html; charset=utf-8",
          "X-Inertia": "true",
          ...versionHeader,
        })
      ),
    }),
  };
}

export interface InertiaPageOptions {
  readonly url?: string;
  readonly version?: string;
  readonly request?: Request;
}

/**
 * The page object for one request: props resolved under the request's
 * partial-reload headers, the deferred announcement, and the page url derived
 * from the request when `url` is absent. `@guren/testing`'s mock builds its
 * page here too, so the two cannot disagree on the payload's shape.
 */
export async function buildInertiaPage(
  component: string,
  props: Record<string, unknown>,
  options: InertiaPageOptions
): Promise<InertiaPagePayload> {
  const resolved = await resolveInertiaProps(
    props,
    readPartialReload(options.request, component)
  );
  return {
    component,
    props: resolved.props,
    url: options.url ?? inertiaPageUrl(options.request) ?? "",
    version: options.version,
    ...(resolved.deferredProps ? { deferredProps: resolved.deferredProps } : {}),
    ...(resolved.liveProps ? { liveProps: resolved.liveProps } : {}),
  };
}

/**
 * The Inertia protocol's page `url` is the request path plus query string, kept
 * relative. Derived from the request when the caller does not override it.
 */
function inertiaPageUrl(request: Request | undefined): string | undefined {
  if (!request) {
    return undefined;
  }

  const { pathname, search } = new URL(request.url);
  return `${pathname}${search}`;
}

async function renderDocument(
  page: InertiaPagePayload,
  options: InertiaOptions
): Promise<string> {
  const defaultEntry =
    process.env.GUREN_INERTIA_ENTRY || "/resources/js/app.tsx";
  const entry = options.entry ?? defaultEntry;
  const title = escapeHtml(options.title ?? DEFAULT_TITLE);
  const isProduction = process.env.NODE_ENV === "production";
  const configuredStyles =
    options.styles ?? parseStylesEnv(process.env.GUREN_INERTIA_STYLES);
  // The dev-default stylesheet points at the *source* file, which only works
  // when nothing has to compile it: with a Vite dev server on the entry the CSS
  // already arrives through the module graph, and Tailwind's `@import
  // 'tailwindcss'` is a bare specifier the browser 404s. An explicit
  // `options.styles` is never filtered; only env-derived styles are.
  const styles =
    !isProduction && options.styles === undefined && isDevServerEntry(entry)
      ? configuredStyles.filter((href) => href !== DEFAULT_DEV_STYLES_ENTRY)
      : configuredStyles;
  const envImportMap = parseImportMap(process.env.GUREN_INERTIA_IMPORT_MAP, {
    context: "GUREN_INERTIA_IMPORT_MAP",
  });
  const importMapEntries = {
    ...(isProduction ? {} : DEV_FALLBACK_IMPORT_MAP),
    ...envImportMap,
    ...options.importMap,
  };
  const importMap = JSON.stringify({ imports: importMapEntries }, null, 2);
  const stylesheetLinks = renderStyles(styles);
  const modulePreloads = isProduction && !isDevServerEntry(entry)
    ? renderModulePreloads(entry, page.component)
    : "";
  const criticalCss = resolveDocumentValue(
    "criticalCss",
    options,
    page.component
  );
  const prepaintScript = resolveDocumentValue(
    "prepaintScript",
    options,
    page.component
  );
  const headMarkup = resolveDocumentValue("head", options, page.component);
  const ssrResult = await tryRenderSsr(page, options);
  const headElements = (ssrResult?.head ?? []).map(normalizeHeadElement);
  const hasCustomTitle = headElements.some((element) =>
    /<title\b[^>]*>/iu.test(element)
  );
  // Inertia v3 contract: the initial page ships in a JSON script element and
  // the container div stays empty (serializePage escapes `<`). One copy: the
  // global is read back from that element, and a second serialized copy is a
  // third of a docs page's gzipped response (RFC 0014).
  const appMarkup =
    ssrResult === undefined
      ? `${pagePayloadElement(page)}<div id="app"></div>`
      : ssrResult.pageEmbedded
        ? ssrResult.body
        : `${ssrResult.body}${pagePayloadElement(page)}`;
  const headSegments = [
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    hasCustomTitle ? "" : `<title>${title}</title>`,
    headMarkup ?? "",
    // Both must precede the stylesheet links: they exist to settle the first
    // paint before the app's own CSS arrives.
    criticalCss ? `<style id="guren-critical">${criticalCss}</style>` : "",
    prepaintScript ? `<script>${prepaintScript}</script>` : "",
    stylesheetLinks,
    modulePreloads,
    ...headElements,
    Object.keys(importMapEntries).length > 0
      ? `<script type="importmap">${importMap}</script>`
      : "",
  ].filter((segment) => segment && segment.length > 0);
  const bodyClass = resolveDocumentValue("bodyClass", options, page.component);
  const bodyAttributes = bodyClass ? ` class="${escapeAttribute(bodyClass)}"` : "";
  const lang = escapeAttribute(options.lang ?? "en");

  return `<!DOCTYPE html>
<html lang="${lang}">
  <head>
    ${headSegments.join("\n    ")}
  </head>
  <body${bodyAttributes}>
    ${appMarkup}${PAGE_GLOBAL_FROM_ELEMENT}
    <script type="module" src="${entry}"></script>
  </body>
</html>`;
}

function pagePayloadElement(page: InertiaPagePayload): string {
  return initialPageElement(serializePage(page));
}

/**
 * `window.__INERTIA_PAGE__` for readers other than the client. Same selector
 * and guards as the client's `getInitialPage` (@guren/inertia-client), so a
 * container carrying a non-payload `data-page` is ignored rather than mounted.
 * A classic inline script, so it has run before the module entry does.
 */
const PAGE_GLOBAL_FROM_ELEMENT =
  `<script>try{var e=document.querySelector('${INITIAL_PAGE_SELECTOR}')||document.getElementById("app"),` +
  `p=JSON.parse(e.tagName==="SCRIPT"?e.textContent:e.getAttribute("data-page"));if(p&&p.component)window.__INERTIA_PAGE__=p}catch(_){}</script>`;

async function tryRenderSsr(
  page: InertiaPagePayload,
  options: InertiaOptions
): Promise<InertiaSsrResult | undefined> {
  const ssrOptions = options.ssr;

  if (ssrOptions?.enabled === false) {
    return undefined;
  }

  const manifest =
    (ssrOptions?.manifest ?? process.env.GUREN_INERTIA_SSR_MANIFEST)?.trim() ||
    undefined;

  const renderer =
    ssrOptions?.render ??
    resolveOptional<InertiaSsrRenderer>(options.container, "inertia.ssrRenderer") ??
    defaultSsrRenderer ??
    (await loadSsrRenderer(
      ssrOptions?.entry ?? process.env.GUREN_INERTIA_SSR_ENTRY
    ));

  if (!renderer) {
    return undefined;
  }

  try {
    const result = await renderer({
      page,
      request: options.request,
      manifest,
    });

    if (!result || typeof result.body !== "string") {
      return undefined;
    }

    return {
      body: result.body,
      head: Array.isArray(result.head) ? result.head : [],
      pageEmbedded: result.pageEmbedded === true,
    };
  } catch (error) {
    console.error(
      "Inertia SSR renderer failed; falling back to client rendering.",
      error
    );
    return undefined;
  }
}

// By module specifier. `import()` of a loaded module still costs a trip through the
// module loader and its own turns of the event loop on every server-rendered page.
const loadedSsrRenderers = new Map<string, InertiaSsrRenderer>();

async function loadSsrRenderer(
  entry: string | undefined
): Promise<InertiaSsrRenderer | undefined> {
  const specifier = entry?.trim();

  if (!specifier) {
    return undefined;
  }

  const normalized = normalizeSsrSpecifier(specifier);
  const loaded = loadedSsrRenderers.get(normalized);

  if (loaded) {
    return loaded;
  }

  try {
    const module = await import(normalized);
    const renderCandidate = extractSsrRenderer(module);

    if (!renderCandidate) {
      console.warn(
        `Inertia SSR entry "${specifier}" does not export a renderer. Expected a default export or a named "render" function.`
      );
      return undefined;
    }

    loadedSsrRenderers.set(normalized, renderCandidate);
    return renderCandidate;
  } catch (error) {
    console.error(`Failed to import Inertia SSR entry "${specifier}".`, error);
    return undefined;
  }
}

function extractSsrRenderer(module: unknown): InertiaSsrRenderer | undefined {
  if (!module || typeof module !== "object") {
    return undefined;
  }

  const candidate =
    typeof (module as Record<string, unknown>).render === "function"
      ? (module as Record<string, InertiaSsrRenderer>).render
      : typeof (module as Record<string, unknown>).default === "function"
        ? (module as Record<string, InertiaSsrRenderer>).default
        : undefined;

  if (!candidate) {
    return undefined;
  }

  return (context) => Promise.resolve(candidate(context));
}

function normalizeSsrSpecifier(specifier: string): string {
  if (specifier.startsWith("file://") || isUrlLike(specifier)) {
    return specifier;
  }

  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const absolute = resolvePath(process.cwd(), specifier);
    return pathToFileURL(absolute).href;
  }

  if (isAbsolute(specifier)) {
    return pathToFileURL(specifier).href;
  }

  return specifier;
}

function isUrlLike(specifier: string): boolean {
  return /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(specifier);
}

/**
 * An absolute http(s) entry means an asset dev server (Vite) is serving the
 * module graph; a same-origin path means source files are served directly,
 * where the raw stylesheet link is the only styling.
 */
function isDevServerEntry(entry: string): boolean {
  return /^https?:\/\//iu.test(entry);
}

function renderStyles(styles: string[]): string {
  if (!styles.length) {
    return "";
  }

  return styles
    .map((href) => `<link rel="stylesheet" href="${escapeAttribute(href)}" />`)
    .join("\n    ");
}
function renderModulePreloads(entry: string, component: string): string {
  const manifest = preloadManifest();

  if (!manifest) {
    return "";
  }

  return modulePreloadUrls(manifest, entry, component)
    .map((href) => `<link rel="modulepreload" href="${escapeAttribute(href)}" />`)
    .join("\n    ");
}

function normalizeHeadElement(element: unknown): string {
  const markup = typeof element === "string" ? element : String(element ?? "");
  const pattern = /href="\/(?!public\/)([^"?]+\.(?:js|css))(\?[^"']*)?"/g;

  return markup.replace(
    pattern,
    (_match, file, query = "") => `href="/public/assets/${file}${query}"`
  );
}

/** One document field: per-response override, then app-wide default, then "". */
function resolveDocumentValue(
  key: keyof InertiaDocumentOptions,
  options: InertiaOptions,
  componentName: string
): string {
  const override = options[key];

  if (override !== undefined) {
    return override;
  }

  const document =
    resolveOptional<InertiaDocumentOptions>(options.container, "inertia.document") ??
    documentOptions;
  const value = document?.[key];

  return (
    (typeof value === "function" ? value({ component: componentName }) : value) ??
    ""
  );
}

export function serializePage(page: InertiaPagePayload): string {
  return JSON.stringify(page).replace(/[<\u2028\u2029]/gu, (char) => {
    switch (char) {
      case "<":
        return "\\u003c";
      case "\u2028":
        return "\\u2028";
      case "\u2029":
        return "\\u2029";
      default:
        return char;
    }
  });
}

export function acceptsJson(request: Request): boolean {
  const accept = request.headers.get("accept")?.toLowerCase() ?? "";

  if (!accept || accept === "*/*") {
    return false;
  }

  if (accept.includes("text/html")) {
    return false;
  }

  return accept.includes("application/json") || accept.includes("json");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return char;
    }
  });
}

function escapeAttribute(value: string): string {
  return value.replace(/[&"]/gu, (char) => {
    if (char === "&") {
      return "&amp;";
    }

    return "&quot;";
  });
}

function parseStylesEnv(value: string | undefined): string[] {
  if (!value) {
    return [];
  }

  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}
