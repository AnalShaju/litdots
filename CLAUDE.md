@AGENTS.md

# litdots

- `components/` holds only the library. `app/` is the website.
- One component = one file with a simple name, no "dot" prefix.
- Each component needs only React and never imports another file from this project.
- Theme prop: `"auto"`, `"light"` or `"dark"`. Auto checks `<html>` first, then the system. Eclipse is always dark.
