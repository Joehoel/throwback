import { make } from "@weft/loom/loom"

import { Container, Panel, Section } from "../layout/layout.component.ts"
import { Logo, PhotoGrid } from "./media.component.ts"

export const brand = make({
  args: { centered: true, size: "default" },
  render: (h, args) =>
    Container(h, {
      centered: args.centered,
      children: [Logo(h, { size: args.size })],
    }),
  scenarios: {
    header: { args: { size: "header" }, steps: [] },
  },
  title: "Logo",
})

const src = new URL("../../../../../artwork/readme-banner.webp", import.meta.url).href

export const gallery = make({
  args: { unavailable: false },
  render: (h, args) =>
    Container(h, {
      children: [
        Section(h, {
          children: [
            Panel(h, {
              children: [
                PhotoGrid(h, {
                  photos: Array.from({ length: 6 }, (_, index) => {
                    const photo = { caption: "15 aug 2024", name: "Foto " + (index + 1), src }

                    if (args.unavailable && index === 1) {
                      return { ...photo, src: null }
                    }

                    return photo
                  }),
                }),
              ],
            }),
          ],
          label: "Fotovoorbeelden",
          width: "profile",
        }),
      ],
    }),
  scenarios: { missing: { args: { unavailable: true }, steps: [] } },
  title: "Fotovoorbeelden",
})
