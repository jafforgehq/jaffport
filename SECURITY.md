# Security policy

Please report vulnerabilities privately through
[GitHub security advisories](https://github.com/jafforgehq/jaffport/security/advisories/new),
not in a public issue. Only the latest version is supported.

## What Jaffport trusts

Process names, command lines, project files and Docker output are untrusted text. They are shown as
text only, stripped of control characters on the command line, and quoted before any replay. The
panel is sandboxed with a strict content security policy and can send only validated actions that
refer to rows by id.

**Start** runs a previously observed command of yours again. Read it in the row's tooltip first if
you do not recognise the server.
