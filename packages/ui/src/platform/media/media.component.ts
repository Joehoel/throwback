import type { Props } from "@weft/design-system/recipe"
import { Array as Arr, String as Str, Function, Predicate } from "effect"
import type { Html } from "effect/ui/html"

import { VStack } from "../layout/layout.component.ts"
import { Text } from "../typography/typography.component.ts"
import { gallery, logo, thumbnail } from "./media.recipe.ts"

const marks = {
  default: {
    height: "216",
    src: new URL("../../../../../artwork/throwback.svg", import.meta.url).href,
    width: "384",
  },
  header: {
    height: "96",
    src: new URL("../../../../../artwork/throwback-horizontal.svg", import.meta.url).href,
    width: "352",
  },
}

const renderLogo = <M>(h: Html.H<M>, props: Props<typeof logo> = {}) =>
  h.img.class(logo.slots.root(props)).attrs({ alt: "Throwback", ...marks[props.size ?? "default"] })

export const Logo = Function.dual<
  (props: Props<typeof logo>) => <M>(h: Html.H<M>) => ReturnType<typeof renderLogo<M>>,
  typeof renderLogo
>((args) => args.length === 2 || Predicate.hasProperty(args[0], "el"), renderLogo)

interface Photo {
  readonly caption: string
  readonly name: string
  readonly src: string | null
}

const preview = <M>(h: Html.H<M>, photo: Photo) => {
  if (photo.src === null || Str.isEmpty(photo.src)) {
    return h.div
      .class(thumbnail.slots.root())
      .attrs({ "aria-label": photo.name, role: "img" })
      .children(Text(h, { children: "Geen miniatuur", size: "detail", tone: "muted" }))
  }

  return h.img.class(thumbnail.slots.root()).attrs({ alt: photo.name, decoding: "async", src: photo.src })
}

type PhotoGridProps = { readonly photos: ReadonlyArray<Photo> }

const renderPhotoGrid = <M>(h: Html.H<M>, props: PhotoGridProps) =>
  h.div.class(gallery.slots.root()).children(
    ...Arr.map(props.photos, (photo) =>
      VStack(h, {
        children: [preview(h, photo), Text(h, { children: photo.caption, size: "detail", tone: "muted" })],
        gap: "xs",
      }),
    ),
  )

export const PhotoGrid = Function.dual<
  (props: PhotoGridProps) => <M>(h: Html.H<M>) => ReturnType<typeof renderPhotoGrid<M>>,
  typeof renderPhotoGrid
>(2, renderPhotoGrid)
