# litdots

Animations made of dots, for React.

<!-- Put a GIF or video of the eclipse here. -->

## How to use it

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

## Props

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

## Run it locally

You need Node.js 20.9 or newer.

```bash
git clone https://github.com/AnalShaju/litdots.git
cd litdots
npm install
npm run dev
```

Open http://localhost:3000 to see the eclipse, or http://localhost:3000/lab to try the props with sliders.

## Project structure

```
components/       the library: one file per animation
  eclipse.tsx
app/              the website
  page.tsx        shows the eclipse full screen
  lab/page.tsx    the eclipse with sliders for its props
  layout.tsx      page title and font
  globals.css     Tailwind and the page colors
```

## License

[MIT](LICENSE)
