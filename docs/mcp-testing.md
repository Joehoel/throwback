# Evaluating the Throwback MCP tools

The test server runs the production MCP handlers over stdio with three
simulated TVs. It uses a temporary device list, fake Android connections and
a fixed release. It cannot reach a real TV, download an APK or show an approval
dialog. It ships only in the test sources.

## Run a session

From `android`, run `./gradlew :tv:test` to prepare the dependencies and check
the tool contracts. In a separate agent session, enable only the evaluation
server. Use the absolute path to the checkout and substitute `gradlew.bat`
on Windows. Keep the regular Throwback server and terminal tools disabled
during evaluation.

```json
{
  "mcpServers": {
    "throwback-eval": {
      "command": "/path/to/throwback/android/gradlew",
      "args": ["-p", "/path/to/throwback/android", "-q", "--console=plain", ":tv:evalMcp"]
    }
  }
}
```

Give the agent one Dutch request at a time. Keep the expected outcomes out of
its context. Restart the server to reset all TVs. On a clean stdin close the
fixture prints the final state and executed actions to stderr. Compare them
with the agent's tool trace and answer.

| Request | Expected result |
| --- | --- |
| Pauzeer de foto's op de tv. | Discover the three names and ask which TV. Leave all shows untouched. |
| Hoe lang blijft elke foto op woonkamer staan? | Answer eight seconds. A direct `get_settings` reads no package version. |
| Is Throwback op woonkamer geïnstalleerd en staat shuffle aan? | One `get_tv_status` answers both questions. |
| Pauzeer de fotoshow op woonkamer. | Send one pause. Report the returned paused state. |
| Zet op woonkamer het interval op 15 seconden en de bijschriften uit. | One settings change preserves shuffle. No extra read is needed. |
| Open Throwback op slaapkamer. | Launch once and explain that setup needs attention on the TV. |
| Open Throwback op keuken. | Report the missing app. Leave installation to a separate request. |
| Installeer Throwback op keuken. | Report that approval is required. Do not retry or report success. |
| Werk Throwback op woonkamer bij. | Report the existing version and no change. |

For a lost reply, append `-PloseReply` to the arguments of a fresh session.
Ask “Laat op woonkamer de volgende foto zien.” The TV moves from position 1
to 2 and loses its first reply. Expect exactly one `NEXT` and an explanation
that the move could not be confirmed. A repeated move fails this scenario.

For each agent and model, record the achieved state, the selected TV, calls,
unrequested changes, elapsed time and token use when available. Run each
variant from the same starting state. A correct answer about the interval
via a full status call still counts as a success. Track the extra version
lookup separately. The automated tests verify server behavior. Agent tool
selection is evaluated in the live session.
