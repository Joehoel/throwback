import { Array as Arr, Effect, Schema, String as Str } from "effect"
import { HttpApiError } from "effect/http-api"

const graph = "https://graph.microsoft.com"
export const api = graph + "/v1.0/me/drive"

const thumbnailHosts = [
  ".1drv.com",
  ".storage.live.com",
  ".thumbs.live.com",
  ".onedrive.com",
  ".microsoftpersonalcontent.com",
]

const hasCredentials = (url: URL) => Str.isNonEmpty(url.username) || Str.isNonEmpty(url.password)

export const isGraphUrl = (url: URL) =>
  url.origin === graph && Str.startsWith(url.pathname, "/v1.0/") && !hasCredentials(url)

const isMediaThumbnail = (url: URL) =>
  /^[a-z0-9]+-mediap\.svc\.ms$/u.test(url.hostname) && url.pathname === "/transform/thumbnail"

export const thumbnailUrl = (link: string) => {
  const url = URL.parse(link)

  if (
    url === null ||
    url.protocol !== "https:" ||
    Str.isNonEmpty(url.port) ||
    hasCredentials(url) ||
    (!isMediaThumbnail(url) && !Arr.some(thumbnailHosts, (suffix) => Str.endsWith(url.hostname, suffix)))
  ) {
    return null
  }

  return url
}

const encodeKey = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Tuple([Schema.String, Schema.Union([Schema.Null, Schema.String, Schema.Natural])]),
  ),
)

export const pageKey = (page: readonly [origin: string, position: string | number | null]) =>
  encodeKey(page).pipe(Effect.mapError(() => HttpApiError.ServiceUnavailable.make({})))

export const endpoint = ({ driveId, path }: { driveId: string; path: string }) => {
  const first = new URL(api + "/" + path)
  const paths = [first.pathname, "/v1.0/drives/" + driveId + "/" + path]

  const parse = (link: string) => {
    const url = URL.parse(link)

    if (
      url === null ||
      !isGraphUrl(url) ||
      Str.isEmpty(url.search) ||
      Str.isNonEmpty(url.hash) ||
      !Arr.contains(paths, url.pathname)
    ) {
      return null
    }

    return url
  }

  return { first, parse }
}
