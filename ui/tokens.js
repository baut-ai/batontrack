// The design tokens: tokens.json is the one source of every
// colour, font family, size, line height, weight, tracking, space, radius,
// shadow, breakpoint and control height the tracker's pages use. This module
// turns it into the :root variables at import, with no build step: a style
// module writes var(--<name>) only, and a media query bp(<name>). The JSON is
// imported as data, so a bundler inlines it and nothing reads a file.
import TOKENS from "./tokens.json" with { type: "json" };

export { TOKENS };

// The groups that become variables, each key its own name.
const VARIABLES = ["colour", "font", "size", "lineHeight", "weight", "tracking", "space", "radius", "shadow"];
// Font sheet addresses are not variables: the page's head links them.
const NOT_VARIABLES = new Set(["sheet", "preconnect"]);

/** A breakpoint's width, for a media query: bp("narrow"). Throws on a name tokens.json lacks. */
export function bp(name) {
  const width = TOKENS.breakpoint[name];
  if (!width) throw new Error("no breakpoint " + name + " in tokens.json");
  return width;
}

function declarations() {
  const out = ["color-scheme:" + TOKENS.scheme];
  for (const group of VARIABLES) {
    for (const [name, value] of Object.entries(TOKENS[group])) {
      if (!NOT_VARIABLES.has(name)) out.push("--" + name + ":" + value);
    }
  }
  out.push("--ctl:" + TOKENS.touch.ctl);
  return out.join(";");
}

/** The :root rule of every token, and the touch screen's control height. */
export const tokensCss =
  ":root{" + declarations() + "}" +
  "@media (pointer:coarse){:root{--ctl:" + TOKENS.touch["ctl-touch"] + "}}";

/** The links that load the font sheet tokens.json names. */
export const fontsHead =
  '<link rel="preconnect" href="' + TOKENS.font.preconnect + '" crossorigin>' +
  '<link rel="stylesheet" href="' + TOKENS.font.sheet + '">';
