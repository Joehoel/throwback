# /// script
# requires-python = ">=3.11"
# dependencies = ["mcp==1.26.0"]
# ///
"""Run with uv after :mcp:test :mcp:installDist. Uses synthetic files only."""

import asyncio
import base64
import os
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

build = Path(__file__).resolve().parents[2] / "build"
classpath = os.pathsep.join(str(build / item) for item in (
    "classes/kotlin/test", "resources/test", "install/throwback-photos/lib/*"
))


async def verify():
    command = StdioServerParameters(
        command="java", args=["-cp", classpath, "fyi.kuijper.throwback.mcp.FixtureKt"]
    )
    async with stdio_client(command) as streams, ClientSession(*streams) as client:
        await client.initialize()
        tools = await client.list_tools()
        names = {tool.name for tool in tools.tools}
        assert {"list_events", "list_photos", "get_photo", "get_preview", "list_marks"} <= names

        async def call(name, **args):
            result = await client.call_tool(name, args)
            assert not result.isError and len(result.content) == 1
            assert "secret" not in result.content[0].text
            return result.structuredContent

        events = await call("list_events", year=2019, search="Texel")
        event = events["events"][0]["eventRef"]
        filters = dict(eventRef=event, missing="description", limit=2)
        page = await call("list_photos", **filters)
        assert not page["photos"] and page["cursor"]
        photos = []
        while page["cursor"]:
            page = await call("list_photos", **filters, cursor=page["cursor"])
            photos.extend(page["photos"])
        assert len(photos) == 3
        ref = dict(photoRef=photos[0]["photoRef"])
        assert await call("get_photo", **ref) == photos[0]
        preview = await client.call_tool("get_preview", ref)
        assert not preview.isError
        text, image = preview.content
        assert image.mimeType == "image/jpeg" and text.type == "text"
        data = base64.b64decode(image.data)
        assert data.startswith(b"\xff\xd8") and b"Exif" not in data
        print(f"{len(names)} tools, {len(photos)} missing descriptions, one JPEG preview")


if __name__ == "__main__":
    asyncio.run(verify())
