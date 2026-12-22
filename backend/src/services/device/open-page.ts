// The page a phone lands on after scanning the QR code of an app that needs the Tendril app: open it, or get it first.

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export function openPageHtml({ name, openUrl, downloadUrl, missing, iphone }: { name: string; openUrl: string; downloadUrl: string; missing: boolean; iphone: boolean }): string {
  const app = escapeHtml(name)
  const body = iphone
    ? `<h1>${app} needs an Android phone</h1><p>It uses features that only run in the Tendril app, which isn't on iPhone yet. Scan the code with an Android phone.</p>`
    : `<h1>Open ${app}</h1>
${missing ? `<p class="note" role="status">The Tendril app isn't on this phone yet. Get it first, then come back here.</p>` : ""}
<a class="${missing ? "second" : "main"}" href="${escapeHtml(openUrl)}">Open in Tendril</a>
<a class="${missing ? "main" : "second"}" href="${escapeHtml(downloadUrl)}">Get the Tendril app</a>
<p>You only install it once. Android may ask you to allow installs from your browser, because the app isn't on Google Play yet.</p>`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${app} on your phone</title>
<style>
:root { color-scheme: light dark; --bg: #fff; --text: #1c1c1c; --muted: #5f5e5b; --line: #d9d8d4; --main: #1c1c1c; --on-main: #fff; --note: #eef3ed }
@media (prefers-color-scheme: dark) { :root { --bg: #161616; --text: #f3f2ef; --muted: #a9a7a1; --line: #3a3937; --main: #f3f2ef; --on-main: #161616; --note: #243024 } }
body { margin: 0 auto; max-width: 26rem; min-height: 100svh; box-sizing: border-box; padding: 2rem 1.5rem; display: flex; flex-direction: column; justify-content: center; gap: .75rem; background: var(--bg); color: var(--text); font: 1rem/1.5 system-ui, sans-serif }
h1 { margin: 0 0 .5rem; font-size: 1.6rem; line-height: 1.2; overflow-wrap: anywhere }
p { margin: .25rem 0; color: var(--muted) }
.note { padding: .75rem 1rem; border-radius: .75rem; background: var(--note); color: var(--text) }
a { display: block; padding: .9rem 1rem; border: 1px solid var(--line); border-radius: .75rem; text-align: center; text-decoration: none; font-weight: 600; color: var(--text) }
a.main { background: var(--main); border-color: var(--main); color: var(--on-main) }
</style>
</head>
<body>
${body}
</body>
</html>
`
}
