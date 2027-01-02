import { makePlugin } from "@weft/engine-html-css/vite"

export const weft = () =>
  makePlugin({
    adapter: "@weft/engine-html-css/adapter",
    include: /\.(?:recipe(?:\.web)?|theme)\.[jt]s$/,
  })
