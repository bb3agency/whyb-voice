import path from "node:path";

const config = {
  plugins: {
    "@tailwindcss/postcss": {},
    // A whole path: Turbopack looks for a relative one inside its own build folder. Every script
    // that builds the site starts in this folder.
    [path.resolve(process.cwd(), "postcss-phone-type.cjs")]: {},
  },
};

export default config;
