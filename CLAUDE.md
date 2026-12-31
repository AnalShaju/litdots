@AGENTS.md

# litdots

- `components/` holds only the library. `app/` is the website.
- One component = one file with a simple name, no "dot" prefix.
- Each component is still one file built with React and Tailwind, and has no imports from this project.
- Use the simplest tool. Extra packages are allowed when they do hard work for us, like motion, input-otp and Radix. Ask me first and list them in the README.
- Theme prop: `"auto"`, `"light"` or `"dark"`. Auto checks `<html>` first, then the system. Eclipse is always dark.
- The look is white, black and one blue (`#006eff`), with soft grey frames and thin borders.
- Components use Tailwind v4 classes for all normal styling.
- Use a small `<style>` only for things Tailwind can't do cleanly, like masks and keyframes.
- Drawing stays in WebGL or canvas.
- The outer element has no margin, width or max-width classes, so a `className` from the user always works.
