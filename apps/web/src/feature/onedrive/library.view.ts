import {
  Button,
  Form,
  Heading,
  HStack,
  IconButton,
  Link,
  MonthField,
  Notice,
  PhotoGrid,
  Text,
  VStack,
} from "@throwback/ui"
import { DateTime, Option, Array as Arr, pipe } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"

import { accountPanel, accountSummary } from "../../platform/application/layout.view.ts"
import { Routes } from "../../platform/routing/routes.define.ts"
import { Action, Message, type Model } from "./onedrive.define.ts"

type H = Html.H<typeof Message.Type>

type State = typeof Model.Type

type PageError = View.Children<typeof Message.Type, never>[number]

type Page = { readonly h: H; readonly model: State; readonly pageError: PageError }

type Folder = NonNullable<State["folders"]>["folders"][number]

const date = new Intl.DateTimeFormat("nl-NL", { dateStyle: "medium", timeZone: "UTC" })

export const choose = (disabled: boolean) =>
  Link({ disabled, href: Routes.OneDriveFolders.href(), icon: "folder", label: "Fotomap kiezen" })

const pagination = (
  h: H,
  model: State,
  next: string | null,
  page: (cursor: string | null) => typeof Action.Type,
) => {
  const previous = model.pages.at(-2)

  if (previous === undefined && next === null) {
    return null
  }

  let status = "Pagina " + model.pages.length

  if (model.busy && "cursor" in model.action) {
    status = "Laden…"
  }

  return HStack(h, {
    align: "center",
    children: [
      IconButton(h, {
        disabled: model.busy || previous === undefined,
        icon: "back",
        label: "Vorige",
        onPress: Message.Run({ action: page(previous ?? null) }),
      }),
      Notice(h, { children: status, tone: "muted" }),
      IconButton(h, {
        disabled: model.busy || next === null,
        icon: "forward",
        label: "Volgende",
        onPress: Message.Run({ action: page(next) }),
      }),
    ],
    gap: "xs",
    justify: "between",
    wrap: true,
  })
}

const folderItem = (h: H, folder: Folder, disabled: boolean, icon: "camera" | "folder" = "folder") =>
  Link(h, {
    accessibleLabel: folder.name + " openen",
    disabled,
    href: Routes.OneDriveFolders.href({ search: { id: folder.id } }),
    icon,
    label: folder.name,
    tone: "row",
  })

export const folders = ({ h, model, pageError }: Page) => {
  const { busy, folders: list } = model

  if (list === null) {
    return null
  }

  const { camera, current, next, parent } = list
  const rows = []

  if (camera !== null) {
    rows.push(folderItem(h, camera, busy, "camera"))
  }

  for (const folder of list.folders) {
    if (folder.id !== camera?.id) {
      rows.push(folderItem(h, folder, busy))
    }
  }

  return accountPanel({
    children: [
      current &&
        Link(h, {
          disabled: busy,
          href: Routes.OneDriveFolders.href({ search: { id: parent ?? undefined } }),
          icon: "back",
          label: "Bovenliggende map",
          tone: "quiet",
        }),
      Heading(h, { children: current?.name ?? "Mijn bestanden", level: 2 }),
      Text(h, {
        children: "Kies de map waar je foto’s in staan. Foto’s in submappen worden overgeslagen.",
        size: "detail",
        tone: "muted",
      }),
      current &&
        Button(h, {
          busy: busy && model.action._tag === "Select",
          disabled: busy,
          label: "Deze map gebruiken",
          onPress: Message.Run({ action: Action.Select({ id: current.id }) }),
          tone: "primary",
        }),
      Arr.isArrayNonEmpty(rows) && VStack(h, { children: rows, gap: "sm" }),
      Arr.isArrayEmpty(rows) &&
        next === null &&
        Text(h, { children: "Geen submappen gevonden.", tone: "muted" }),
      pageError || pagination(h, model, next, (cursor) => Action.Browse({ cursor, id: current?.id ?? null })),
    ],
    h,
  })
}

const photoCaption = (file: NonNullable<State["preview"]>["photos"][number]) =>
  Option.fromNullOr(file.date).pipe(
    Option.flatMap(DateTime.make),
    Option.match({ onNone: () => file.name, onSome: DateTime.formatIntl(date) }),
  )

const previewPhotos = (h: H, model: State, pageError: PageError) => {
  const { preview } = model

  if (preview === null) {
    if (model.busy && model.action._tag === "Preview") {
      return Notice(h, { children: "Fotovoorbeelden ophalen…", tone: "muted" })
    }

    return null
  }

  let empty = "Geen foto’s gevonden. Kies een map waar de foto’s direct in staan."

  if (preview.month !== null) {
    empty = "Geen foto’s gevonden uit deze maand. Probeer een andere maand of open een submap."
  }

  if (preview.next !== null) {
    empty = "Op dit deel van de lijst staan geen passende foto’s. Zoek verder op de volgende pagina."
  }

  return VStack(h, {
    children: [
      Arr.isReadonlyArrayNonEmpty(preview.photos) &&
        PhotoGrid(h, {
          photos: Arr.map(preview.photos, (file) => ({
            caption: photoCaption(file),
            name: file.name,
            src: file.image,
          })),
        }),
      Arr.isReadonlyArrayEmpty(preview.photos) && Text(h, { children: empty, tone: "muted" }),
      pageError ||
        pagination(h, model, preview.next, (cursor) => Action.Preview({ cursor, month: preview.month })),
    ],
    gap: "lg",
  })
}

const monthFilter = (h: H, model: State) => {
  const { action, busy, preview } = model
  const source = preview ?? action
  const filtered = "month" in source && source.month !== null

  const searching =
    busy &&
    preview !== null &&
    model.pages.length === 1 &&
    action._tag === "Preview" &&
    action.cursor === null

  let error

  if (model.problem === "month") {
    error = "Kies een geldige maand of vul een jaar en maand in, bijvoorbeeld 2024-08."
  }

  return Form(h, {
    children: [
      MonthField(h, {
        disabled: busy,
        error,
        label: "Filter op maand",
        name: "month",
        onUpdate: (value) => Message.MonthChanged({ value }),
        value: model.month,
      }),
      HStack(h, {
        children: [
          Button(h, {
            busy: searching,
            disabled: busy,
            grow: true,
            icon: "search",
            label: "Zoeken",
            submit: true,
          }),
          filtered &&
            Link(h, {
              disabled: busy,
              grow: true,
              href: Routes.OneDrive.href(),
              label: "Alle maanden",
              tone: "quiet",
            }),
        ],
        gap: "sm",
        wrap: true,
      }),
    ],
    inline: true,
    submit: Message.Filter(),
  })
}

export const linked = ({ folder, h, model, pageError }: Page & { folder: Folder | null }) =>
  VStack(h, {
    children: [
      accountPanel({
        children: [
          accountSummary({
            action: model.problem !== "missing" && pipe(h, choose(model.busy)),
            h,
            label: "Alleen lezen",
            title: folder?.name ?? "Nog geen fotomap",
            tone: "success",
          }),
          folder === null &&
            Text(h, {
              children: "Er is geen camera-album gevonden. Kies de map waarin je foto’s staan.",
              tone: "muted",
            }),
          folder && monthFilter(h, model),
          folder && previewPhotos(h, model, pageError),
        ],
        h,
      }),
      Text(h, {
        children: "Throwback toont alleen voorbeelden uit deze map. Je foto’s blijven bij Microsoft.",
        size: "detail",
        tone: "muted",
      }),
      Link(h, {
        disabled: model.busy,
        href: Routes.OneDriveDisconnect.href(),
        icon: "unlink",
        label: "OneDrive loskoppelen",
        tone: "danger",
      }),
    ],
    gap: "lg",
  })
