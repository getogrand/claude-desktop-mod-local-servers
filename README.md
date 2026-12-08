# local-servers

A Claude Code mod for the Claude Desktop app that lists the local web servers your session has opened and are still running.

Each server gets a card with a thumbnail of the last page you saw on it. Click the card's thumbnail or host to jump back to that exact page in the built-in browser.

![The Local servers pane with three server cards in the Claude Desktop app](docs/screenshot.png)

## Install

At the prompt of a terminal session:

```
/plugin install local-servers --marketplace getogrand/claude-desktop-mod-local-servers
```

Answer `y` to add the marketplace, then choose a scope.

From a shell:

```bash
claude plugin install local-servers --marketplace getogrand/claude-desktop-mod-local-servers
```

In the Desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `getogrand/claude-desktop-mod-local-servers`, then **Add plugin**.

## Use

- The **Local servers** pane opens when a session starts. Run `/local-servers` to bring it back.
- A server shows up once the session touches it: a `localhost`, `127.0.0.1`, `[::1]`, `0.0.0.0` or `*.localhost` URL in a Bash command's output, or a page opened in the built-in browser.
- Only servers that are still listening are listed. Stop a server and its card disappears within a few seconds.
- Click a card to open its last page. The pane closes so the browser can come to the front; `/local-servers` opens it again.
- Run `/local-servers-list` to get the same servers as text in the chat: host, port and the last path seen. It works where no pane can show, such as in other apps that run Claude Code.

## How it works

- **Live check**: every 3 seconds the mod reads the listening TCP ports with `lsof`.
- **Last page**: every 3 seconds it reads `location.href` from the browser tabs that are on a local server, so pages you reach by clicking around are tracked too. It never runs anything on tabs for other sites.
- **Thumbnails**: when a tab's URL changes, the mod takes one small screenshot of that tab. Thumbnails stay after the browser closes.
- **Opening**: if a tab is already on that server, the mod reuses it and brings it to the front at once, then loads the page. Otherwise it opens the page in the built-in browser.

## Limits

- The list covers the current session only.
- A server started outside the session shows up once you open it in the built-in browser.
- A thumbnail is refreshed when the URL changes, not when the page changes in place (hot reload, client-side state).
- Live checks use `lsof`, so they work on macOS and Linux.

## Development

```bash
claude plugin validate .
claude plugin test .
```

To try a local copy, start Claude Code with `--plugin-dir <this folder>`.

## License

[MIT](LICENSE)
