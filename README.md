# litdots

Animations made of dots, for React.

<!-- Put a GIF or video of the eclipse here. -->

## Eclipse

Copy [`components/eclipse.tsx`](components/eclipse.tsx) into your project. It needs only React, and a browser with WebGL.

The eclipse fills its parent, so give the parent a height:

```tsx
import Eclipse from "./components/eclipse";

export default function Example() {
  return (
    <div style={{ height: "100vh" }}>
      <Eclipse accent="#ff5414" spring={14} />
    </div>
  );
}
```

The light follows the mouse or a finger, and a click or tap sends out a wave. If the visitor prefers reduced motion, it shows a still picture.

### Props

All props are optional.

| Name | Type | Default | What it does |
| --- | --- | --- | --- |
| `color` | `string` | `"#f5f0e8"` | Main dot color. |
| `accent` | `string` | `"#ff5414"` | Color of the crescent's outer edge and tips. |
| `background` | `string` | `"#050506"` | Color behind the dots. |
| `density` | `number` | `300` | Dots per circle. More dots also means more circles. |
| `dotSize` | `number` | `1` | Dot size from 0 to 1, where 1 is the largest that never touches. |
| `glow` | `number` | `1` | Size of the dots in the rays. |
| `rays` | `number` | `1` | Length of the rays. |
| `speed` | `number` | `1` | Pace of the idle motion. |
| `spring` | `number` | `14` | Pull of the light towards the pointer. Lower feels heavier. |
| `interactive` | `boolean` | `true` | Follow the pointer and send out a wave on click or tap. |
| `className` | `string` | none | Extra CSS classes for the canvas. |

## Delete button

A delete button for any card. Press it and the card breaks into grains that fly into the button, which then becomes an Undo button with a countdown. Undo brings the card back the same way. When the time is over, the space closes and `onDelete` runs.

It works with a keyboard and tells screen readers what happened. If the visitor prefers reduced motion, or the browser has no WebGL, the card simply fades. It also fades inside a rotated or skewed parent.

Copy [`components/delete-button.tsx`](components/delete-button.tsx) into your project. It needs React 19 and Tailwind CSS v4. Then wrap a card in it:

```tsx
"use client";

import { useState } from "react";
import DeleteButton from "./components/delete-button";

export default function Example() {
  const [deleted, setDeleted] = useState(false);
  if (deleted) return null;

  return (
    <DeleteButton label="Launch notes" onDelete={() => setDeleted(true)}>
      <div className="rounded-2xl border border-neutral-200 bg-white py-5 pr-20 pl-5 text-black">
        <p className="font-medium">Launch notes</p>
        <p className="text-sm text-neutral-500">Document, 14 pages</p>
      </div>
    </DeleteButton>
  );
}
```

Leave about 80px free on the right of the card (`pr-20`), so text never goes under the button.

### Props

Only `children` and `label` are required.

| Name | Type | Default | What it does |
| --- | --- | --- | --- |
| `children` | `ReactNode` | required | The card to delete. |
| `label` | `string` | required | Name of the card, used in "Launch notes deleted" and by screen readers. |
| `onDelete` | `() => void` | none | Runs after the Undo time, once the space has closed. Remove the card here. |
| `onUndo` | `() => void` | none | Runs when Undo is pressed. |
| `undoTime` | `number` | `4500` | Time to press Undo, in milliseconds. |
| `accent` | `string` | `"#006eff"` | Color of the grains and the Undo button. Any CSS color, also `var(--primary)`. |
| `theme` | `"auto" \| "light" \| "dark"` | `"auto"` | Auto follows a `dark` or `light` class (or `data-theme`) on `<html>`, then the system. |
| `className` | `string` | none | Extra CSS classes for the wrapper. Padding set here closes with the card. |

## Run it locally

You need Node.js 20.9 or newer.

```bash
git clone https://github.com/AnalShaju/litdots.git
cd litdots
npm install
npm run dev
```

Then open:

- http://localhost:3000 to see the eclipse
- http://localhost:3000/lab to try its props with sliders
- http://localhost:3000/delete to see the delete button

## Project structure

```
components/       the library: one file per animation
  eclipse.tsx
  delete-button.tsx
app/              the website
  page.tsx        shows the eclipse full screen
  lab/page.tsx    the eclipse with sliders for its props
  delete/page.tsx the delete button on a card
  layout.tsx      page title and font
  globals.css     Tailwind and the page colors
```

## License

[MIT](LICENSE)
