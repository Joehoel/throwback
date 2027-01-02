import { Container, Heading, HStack, Logo, Panel, Section, Text, VStack } from "@throwback/ui"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"

interface Block<M> {
  readonly children: View.Children<M, never>
  readonly gap?: "md" | "lg"
  readonly h: Html.H<M>
}

export const centeredPage = <M>({ children, gap = "md", h }: Block<M>) =>
  Container(h, {
    centered: true,
    children: [VStack(h, { align: "center", children: [Logo(h), ...children], gap })],
    fullScreen: true,
  })

export const accountRow = <M>({
  action,
  content,
  h,
}: {
  action: View.Content<M> | false
  content: View.Content<M>
  h: Html.H<M>
}) => HStack(h, { align: "center", children: [content, action], justify: "between", wrap: true })

export const accountPage = <M>({
  action,
  children,
  h,
  title,
}: {
  action: View.Content<M>
  children: View.Children<M, never>
  h: Html.H<M>
  title: string
}) =>
  Container(h, {
    children: [
      Section(h, {
        children: [
          VStack(h, {
            children: [
              accountRow({ action, content: Logo(h, { size: "header" }), h }),
              Heading(h, { children: title, level: 1, size: "display" }),
              ...children,
            ],
            gap: "lg",
          }),
        ],
        label: title,
        width: "profile",
      }),
    ],
    fullScreen: true,
  })

export const accountPanel = <M>({ children, gap = "lg", h }: Block<M>) =>
  Panel(h, { children: [VStack(h, { children, gap })] })

export const accountSummary = <M>({
  action,
  h,
  label,
  title,
  tone = "muted",
}: {
  action: View.Content<M> | false
  h: Html.H<M>
  label: string
  title: string
  tone?: "muted" | "success"
}) =>
  accountRow({
    action,
    content: VStack(h, {
      children: [
        Text(h, { children: label, size: "detail", tone }),
        Heading(h, { children: title, level: 2 }),
      ],
      gap: "xs",
    }),
    h,
  })
