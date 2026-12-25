/**
 * A `.ts` test that renders a page with `astro/container` imports a `.astro` file, which `tsc`
 * cannot resolve on its own; `astro check` still resolves the real component first.
 */
declare module '*.astro' {
  const component: import('astro/runtime/server/index.js').AstroComponentFactory;
  export default component;
}
