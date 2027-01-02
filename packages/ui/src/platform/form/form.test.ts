import { layer } from "@effect/vitest"
import { Effect, Schema, String as Str, pipe } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"

import { Button } from "../button/button.component.ts"
import { VStack } from "../layout/layout.component.ts"
import { Logo } from "../media/media.component.ts"
import { Heading } from "../typography/typography.component.ts"
import { TextField } from "./form.component.ts"

const Message = UiSchema.TaggedEnum({ Changed: { value: Schema.String }, Reset: {} })

const Editor = Html.component({
  message: Message,
  model: Schema.String,
  name: "Title editor",
}).make({
  init: () => "",
  update: (_, message) => Message.match(message, { Changed: ({ value }) => value, Reset: () => "" }),
  view: (h, value) => {
    let title = value

    if (Str.isEmpty(title)) {
      title = "Zonder titel"
    }

    return pipe(
      h,
      VStack({
        children: [
          pipe(h, Logo({ size: "header" })),
          pipe(h, Heading({ children: title, level: 1 })),
          pipe(
            h,
            TextField({
              label: "Titel",
              maxLength: 80,
              name: "title",
              onUpdate: (text) => Message.Changed({ value: text }),
              value,
            }),
          ),
          pipe(h, Button({ label: "Herstellen", onPress: Message.Reset() })),
        ],
      }),
    )
  },
})

layer(TestHost.layer())((it) => {
  it.effect("preserves the logo variant and form messages when composing components with pipe", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Editor, {})
      const title = HtmlLocator.role("heading")

      yield* play.expect(Locator.attr("width", "352")).toExist()

      yield* play.expect(title).toHaveText("Zonder titel")

      yield* play.type(HtmlLocator.label("Titel"), "Dubrovnik")

      yield* play.expect(title).toHaveText("Dubrovnik")

      yield* play.click(HtmlLocator.role("button", { name: "Herstellen" }))

      yield* play.expect(title).toHaveText("Zonder titel")
    }),
  )
})
