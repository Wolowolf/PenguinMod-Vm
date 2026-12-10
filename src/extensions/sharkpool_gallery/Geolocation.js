/* eslint-disable */
// Desktop fork (docs/EXTENSION-ROADMAP.md step 3): the SharkPool gallery's Geolocation.js, moved into
// the VM as a built-in extension. The code is the gallery file, changed only where marked "Desktop fork" (distance: the angle is turned into degrees).
// It runs inside a function that gives it the gallery's Scratch object (extension-support/desktop-gallery-extension.js)
// and hides the names a bundler would act on (require, module, exports, define, global, process, Buffer, setImmediate, __dirname, __filename): they are undefined, as in the gallery's <script>.
// Desktop fork (section 154): random numbers and the clock come from the runtime: Math.random, Date.now,
// performance.now and new Date() are Scratch.vm.runtime.pmRandom / pmDateNow / pmPerfNow (new Date(pmDateNow())).
const pmMathUtil = require('../../util/math-util'); // Desktop fork (section 297): the shared clamp
module.exports = require('../../extension-support/desktop-gallery-extension')(function (Scratch, require, module, exports, define, global, process, Buffer, setImmediate, __dirname, __filename) {
// Name: Geolocation
// ID: SPgeolocation
// Description: Grab the users location and other information, and watch it for changes.
// By: SharkPool
// License: MIT

// Version 1.2.0 (also has the blocks of SamuelLouf's Geolocation extension, which it replaced)

(function (Scratch) {
  "use strict";
  if (!Scratch.extensions.unsandboxed) throw new Error("Geolocation must run unsandboxed");

  const menuIconURI =
"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNS42NTYiIGhlaWdodD0iMjUuNjU2IiB2aWV3Qm94PSIwIDAgMjUuNjU2IDI1LjY1NiI+PHBhdGggZD0iTTEgMTIuODI4QzEgNi4yOTYgNi4yOTYgMSAxMi44MjggMXMxMS44MjggNS4yOTYgMTEuODI4IDExLjgyOC01LjI5NiAxMS44MjgtMTEuODI4IDExLjgyOFMxIDE5LjM2IDEgMTIuODI4eiIgZmlsbD0iIzAyOWZlOCIgc3Ryb2tlPSIjMTA2N2IzIiBzdHJva2Utd2lkdGg9IjIiLz48cGF0aCBkPSJNNS4wMDkgMTMuMDIxYS4wOC4wOCAwIDAgMC0uMDcyLS4wMDJjLS4wMDItLjA2My4wMDItLjQwOC4wMDItLjQyOC4wMDEtLjA0MS41NDItMS4yMDIuNTQ3LTEuMTMgMCAuMDUzLS4wOC4wNy0uMDk0LjEyMy4xMjUtLjEwMy4zOTQtLjE5NS4xODctLjMxMmEuMy4zIDAgMCAxLS4xNDQtLjE1OGMtLjAzOC0uMDgyLS4wODUtLjEyOS0uMTc3LS4xNDNhMSAxIDAgMCAwLS4xLS4wMDdxLjA0OC0uMTkyLjEwMy0uMzgxbC4wMS0uMDMxcS4wMTUtLjA1Ni4wMzQtLjExMmwuMDE0LS4wNDEuMDU1LS4xNjYuMDI5LS4wOC4wMjctLjA3NS4wMzctLjA5OC4wMjMtLjA1Ny4wNjUuMDVjLjIxNi4xNzEuMzk0LjQ0Mi4zMzYuNzI1LjA2NSAwIC4xMTctLjA1My4xMzYtLjExNy4wMjUtLjA4MiAwLS4xNzItLjAxOC0uMjUzYS4wNDYuMDQ2IDAgMCAxIC4wNDMtLjA1Ny4yMzguMjM4IDAgMCAwIC4xODgtLjQxNi4wNDUuMDQ1IDAgMCAxIC4wMS0uMDcxLjQ5LjQ5IDAgMCAwIC4zLS4zOS4wNDYuMDQ2IDAgMCAxIC4wNjgtLjA0Yy4xNDcuMDYzLjMxNi4xNDUuMzgzLjMuMDM4LjA4Ny4wMDUuMjE3LjEwNC4yNjMuMTE4LjA1NC4yMzctLjAzOC4zMjUtLjEwOGEuMDQ2LjA0NiAwIDAgMSAuMDc3LjAzMmMuMDM4LjM0OC4xMzUuNjg3LjI4OCAxLjAwMWEuMDQ1LjA0NSAwIDAgMS0uMDYyLjA2MmMtLjA4Mi0uMDQzLS4xODguMDY2LS4yNTkuMDk5YS4zNC4zNCAwIDAgMS0uMjQ1LjAwNmMtLjEwOC0uMDMyLS4yMDMtLjA2NS0uMzE2LS4wMzYtLjA3OS4wMi4wNzEuMTMuMDcxLjEzYS4wNDYuMDQ2IDAgMCAxIC4wNDQuMDU4LjM5LjM5IDAgMCAwIC4xMjUuMzcuMDQ2LjA0NiAwIDAgMS0uMDIuMDc0Yy0uMDc1LjAyNC0uMTUuMDUzLS4yMjcuMDcxYS4xMy4xMyAwIDAgMS0uMTE3LS4wMTRjLS4wMzgtLjAzLS4wNjEtLjA4LS4wODItLjEyNWEuMi4yIDAgMCAxLS4wMy4wNGMtLjA0Ny4wNS0uMTEyLjA1Ny0uMTc1LjA3OS0uMDg5LjAzLS4xOTEuMTEzLS4xNDIuMjE4YS4wNDYuMDQ2IDAgMCAxLS4wMzkuMDY4Yy0uMTc1LjAxNy0uNDk4LjM0LS41MDMuMzk4YS4zLjMgMCAwIDEtLjA2Ny4xNTRjLS4wOTIuMTEzLS4yMzYuMTUtLjM1My4yMjgtLjI3OC4xODMtLjAxOC41NDgtLjE4NC43OTFhLjA0Ni4wNDYgMCAwIDEtLjA3MS4wMS41LjUgMCAwIDEtLjExLS4yNjZjLS4wMDUtLjA2LjAxOC0uMTE3LjAxNC0uMTc1YS4wOC4wOCAwIDAgMC0uMDM4LS4wNnoiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZiIgc3Ryb2tlLXdpZHRoPSIuNSIvPjxwYXRoIGQ9Ik00LjkzNSAxMi44MjhhNy44OTMgNy44OTMgMCAxIDEgMTUuNzg2IDAgNy44OTMgNy44OTMgMCAwIDEtMTUuNzg2IDB6IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmYiIHN0cm9rZS13aWR0aD0iLjUiLz48cGF0aCBkPSJNNS45OTggOS4wMzFhLjQuNCAwIDAgMS0uMTM3LjA4NnEuMDQzLS4wODMuMDktLjE2MmE4IDggMCAwIDEgLjg1OC0xLjIyOC4zLjMgMCAwIDEgLjE0Mi4wOTJjLjA1Ny4wNjkuMDQ4LjEwNS4wMTEuMTYzYS40LjQgMCAwIDAgLjA5OC0uMDI1LjIzLjIzIDAgMCAxIC4xMTUgMCAuMzYuMzYgMCAwIDEgLjE4LjE0Yy4wNzMuMDk4LjEyLjIxNS4xNzQuMzI1bC4xNy4zNDljLjA1LjEuMTQzLjMxNS0uMDAxLjM4N2EuMTUuMTUgMCAwIDEtLjE2LS4wMjVjLS4wMy0uMDI0LS4wNzQtLjA5Mi0uMTE4LS4xMTJxLjAyMy4xODcuMTAyLjM1N2EuMDQ2LjA0NiAwIDAgMS0uMDUxLjA2Ni4zLjMgMCAwIDAtLjEyMy0uMDAzYy4wMi4wOTUuMDE5LjE5My0uMDY4LjI1N2EuMDQ1LjA0NSAwIDAgMS0uMDY2LS4wMjcgMSAxIDAgMCAwLS41NjEtLjYuMDQ2LjA0NiAwIDAgMSAwLS4wODZjLjEwMi0uMDI3LjIxMy0uMDI1LjMxMy0uMDYyYS4yNC4yNCAwIDAgMCAuMTI3LS4wOTVjLjAyNS0uMDQ3IDAtLjA5NC0uMDE0LS4xNDItLjA0OS0uMTY1LS4xMi0uMzkyLS4zMy0uMzk3LS4yMDMtLjAwNS0uMTYuMjQ0LS4yMTIuMzc0LS4wNDUuMTA3LS4xNC4xODgtLjI1OS4xNDgtLjA0My0uMDE1LS4wOTEtLjA1Mi0uMTM1LS4wMmEuMi4yIDAgMCAwLS4wNTMuMDgzYy0uMDI3LjA1NS0uMDQ4LjExMi0uMDkyLjE1N3ptMi44NyA3LjM5MWMuMDY5LjIzOS0uMTg3LjM2NC0uMjY0LjU1NS0uMDk0LjIzMy0uMDAyLjUtLjEwNy43MzNhLjQuNCAwIDAgMS0uMjE0LjIxYy0uMTE2LjA1Mi0uMjM0LjA3OC0uMzI4LjE3LS4xNzIuMTY5LS4yNDMuNDMtLjM1Ni42NWE3Ljg1IDcuODUgMCAwIDEtMi4zMzgtMy42NjJsLjAwMy4wMDFjLjE3NS0uMTQyLjI4My0uNDMzLjU1Mi0uMzU4YS4wNDYuMDQ2IDAgMCAxIC4wMjcuMDY2bC0uMDIxLjA0Ny40Ni4wNmMuMTI3LjAxNS4yOTUuMDA4LjM4NS4xMTIuMDQuMDQ1LjA2LjEwMy4wOTcuMTQ4cS4wNzIuMDc4LjE3NS4xMTJjLjExLjA0Mi4yMzIuMDU1LjM0LjEwM2EuNS41IDAgMCAxIC4yMy4xNzkuMy4zIDAgMCAxIC4wNDUuMTI2Yy4wMDYuMDY3LS4wMTcuMTA1LjA1LjE1LjA2Ny4wNDYuMTUxLjA3OC4yMjQuMTE2cS4wOS4wNDguMTgzLjA5NGMuMTI3LjA2MS4yNTMuMDM5LjM4My4wNzZhLjMuMyAwIDAgMSAuMTMuMDhsLjA1MS4wNTRjLjAzNi4wMjguMDguMDI3LjEyMy4wMzUuMDg0LjAxNi4xNDcuMDU4LjE3LjE0M3ptLTMuNTM0LTIuNDQ0Yy0uMDc4LS4wMi0uMTU2LS4wMjgtLjIxOC0uMDgzLS4wNDEtLjAzNy0uMDY3LS4wODItLjEyMi0uMWwtLjAyLS4xNzhxLjA0OC4wMTcuMDg3LjAzNGExIDEgMCAwIDEgLjE1OC4wODdjLjA0NC4wMy4wODUuMDczLjEzMi4wOTcuMDYzLjAzMi4xMzguMDE3LjIwNy4wMTdhMyAzIDAgMCAxIC4yMDYuMDA2Yy4wMzYuMDAzLjA2NC4wNS4wMzIuMDc3LS4wNjYuMDU2LS4xNDEuMTE2LS4yMy4xMjQtLjA5Mi4wMDgtLjE0OS0uMDU3LS4yMzItLjA4em0uNjQzLjA4Yy4wODQuMDAyLjE5My4wNDcuMTM5LjE1YS4wNC4wNCAwIDAgMS0uMDQuMDIzYy0uMDkzLS4wMDctLjE2OC4wMi0uMjU4LjAzNWEuMTcuMTcgMCAwIDEtLjEyNS0uMDIxLjA1LjA1IDAgMCAxLS4wNDItLjA1OC4wNS4wNSAwIDAgMSAuMDI5LS4wNDNjLjAyNy0uMDM0LjA1Ni0uMDc1LjA5Ny0uMDg3LjA1OC0uMDE3LjE0IDAgLjIuMDAxem0zLjk2Ny00Ljk5YS41LjUgMCAwIDAtLjE1Ni4wNThjLS4wNDMuMDI3LS4wNzEuMDY4LS4xMDguMTAyLS4wNjkuMDY0LS4xMzguMDY5LS4yMy4wNjQtLjIyNi0uMDEtLjMyNy4yMTQtLjM5OS4zOTQtLjA2LjE1Ni0uMTI4LjMxMS0uMjc1LjQwM2EuMDQ2LjA0NiAwIDAgMS0uMDY4LS4wNC4yMi4yMiAwIDAgMC0uMTM1LS4xODdjLS4wNC0uMDE2LS4wODYtLjAyMS0uMTE1LS4wNTQtLjAzNi0uMDQtLjAyNC0uMDgxLS4wMi0uMTI5LjAwNC0uMDgzLS4wMjgtLjE0OC0uMDY0LS4yMjJhLjU1LjU1IDAgMCAxLS4wNjUtLjMxOGMuMDE0LS4xMTIuMDYtLjIxNi4xMDQtLjMxOC4wNS0uMTIxLjExMi0uMjQ5LjExNS0uMzg0LjAwMi0uMTU4LS4wODctLjI4MS0uMTctLjQwNi0uMDcyLS4xMS0uMDQ3LS4yNTMtLjEzNy0uMzVhLjI5LjI5IDAgMCAwLS4zMjYtLjA3Mi4wNDUuMDQ1IDAgMCAxLS4wNjYtLjAyNy4xOC4xOCAwIDAgMSAuMDI3LS4xNDRsLS4xMDYtLjAzNWEuMDQ2LjA0NiAwIDAgMS0uMDItLjA3NS4zLjMgMCAwIDEgLjA2NC0uMDU4LjIzLjIzIDAgMCAxLS4wNzctLjE3YzAtLjAyNC4wMi0uMDQ1LjA0NS0uMDQ1bC4yODMtLjAwMS0uMDM3LS4xNGEuMDQ1LjA0NSAwIDAgMSAuMDQzLS4wNThjLjE1OC4wMTguMjc1LS4wMzMuNDE3LS4wOS4xLS4wNDIuMjEzLS4wNC4zMTktLjAzN2EuNy43IDAgMCAxIC4yNzcuMDVxLjA2OC4wMy4xMi4wODRsLjAyNi4wMjlxLjAzNS4wMjcuMDIzIDBjLjAwNS0uMDEtLjAwNy0uMDQzLS4wMDYtLjA1OC4wMDctLjA3NS4wOC0uMTIuMTQ5LS4xMjkuMDY5LS4wMDguMTM1LjAxNC4yMDQtLjAwMy4wNi0uMDE2LjExNi0uMDUuMTc1LS4wNy4wOS0uMDMyLjItLjA0Mi4yNzIuMDMzYS4xNy4xNyAwIDAgMSAuMDUuMTJjLjE0NC0uMDI5LjM4NS0uMDcyLjQwNC4wODZhLjExLjExIDAgMCAxLS4wMzEuMDlxLjA0NCAwIC4wODYuMDEzYS4wNDYuMDQ2IDAgMCAxIC4wMi4wNzVjLS4wODQuMDg3LjA0NS4wMzYuMDg5LjAyM2EuNDQuNDQgMCAwIDEgLjQuMDgzLjA1LjA1IDAgMCAxIC4wMS4wNDRjLS4wMzMuMTM5LS4xOTkuMDkzLS4yNzIuMTg2LS4wNDMuMDU1LS4wMzUuMTQtLjA0Ni4yMDVhLjQuNCAwIDAgMS0uMDcuMTdjLS4wOTEuMTUuMDM5LjM1Ny0uMDQ1LjUxNC0uMDM2LjA3LS4yMjIuNTU1LS4yMzIuNTcxLS4wOTIuMTY3LS4yODEuMTg1LS40NDYuMjIzem0uNTM2LjcxNGMtLjA4My0uMDA3LS4yLS4wMjYtLjI1Mi0uMDk5LS4wNTgtLjA4Mi0uMDA1LS4yMi0uMDktLjI4NWEuMS4xIDAgMCAxIDAtLjExNWMuMDQ3LS4wOC4xMDctLjA1Ni4xNTUtLjA0NHEuMDY1LjAxOC4xMDguMDY4Yy4wNDkuMDU3LjA4LjA4Ny4xNi4wNjYuMTA3LS4wMy4xOTUtLjEyNS4zMTUtLjEwNC4wOS4wMTYuMDc5LjA4OC4wNjQuMTYtLjAyLjA5OC0uMDQ0LjIyLS4xMzMuMjc5YS41NC41NCAwIDAgMS0uMzI3LjA3NHptMS44NzYtMi4zMTZjLjAxOS0uMTA3LjExNS0uMTUzLjIxNC0uMTM2cS4wMi4wMDMuMDI5LjAyM2MuMDQ2LS4wMTkuNjQ4LS4xMDguNjYzLS4wMzQuMDExLjA2LS4wNC4xMjEtLjA5My4xMzYtLjA1Mi4wMTYtLjEwNS0uMDAyLS4xNTQtLjAxNi0uMDM0LS4wMDgtLjA1LS4wMTktLjA4MyAwLS4wNDQuMDI2LS4wMjcuMDM4LS4wMjcuMDgzLjAwMS4wODktLjI3Ny4xNjQtLjI3Ny4xNjQtLjAyLjAyNi0uMDQ5LjA1LS4wNzIuMDczLS4wMTIuMDEtLjIyLS4xNy0uMi0uMjkzem0zLjc1NSA3LjMyMmMtLjExMS41MS0uNTcxLjgxMy0uODMgMS4yNGExLjEgMS4xIDAgMCAwLS4xNDcuMzdjLS4wMjcuMTU0LjAxMS4zLjAzNS40NTIuMDI5LjE5LjAwOS40MjYtLjE4Ni41Mi0uMDQ5LjAyNS0uMTA2LjAzMy0uMTQ3LjA3N3MtLjA0Ny4xMS0uMDUyLjE2N2MtLjAwOC4wOTUtLjAxLjE4Ny0uMDQ0LjI3OC0uMDc0LjItLjIyLjM3Mi0uMzUuNTM4LS4xMTYuMTUtLjIwNi4zNS0uMzY5LjQ1Ni0uMTA0LjA2OC0uMjQ2LjA3Ni0uMzY3LjA4Ni0uMTA3LjAwOS0uMjU4LjAzMS0uMzYtLjAxNC0uMDY4LS4wMy0uMTA0LS4xMy0uMTMzLS4xOTNhMiAyIDAgMCAxLS4xMDQtLjI5MWMtLjA2NS0uMjMzLS4xMjQtLjQ2NC0uMTk0LS42OThzLS4xMi0uNDc2LS4wODQtLjcyYy4wMi0uMTM3LjA1OC0uMjcyLjA0NS0uNDEyYS43NS43NSAwIDAgMC0uMTE1LS4zM2MtLjA1OC0uMDktLjE1Ni0uMTU0LS4xOTktLjI1LS4wNDMtLjA5OC0uMDA2LS4xOTMuMDI5LS4yODUuMDIyLS4wNTcuMDUtLjEyNi4wMjktLjE4Ny0uMDIzLS4wNjctLjA5NS0uMDY2LS4xNTEtLjA4Ni0uMDc0LS4wMjctLjEzLS4wOC0uMTkxLS4xMjgtLjA0Ny0uMDM2LS4xMDMtLjA4My0uMTY3LS4wNjgtLjA0NC4wMS0uMDc4LjA0OC0uMTE1LjA3My0uMDguMDU3LS4xNjguMDYtLjI2My4wNTUtLjA3NC0uMDA2LS4xNDUtLjAxMy0uMjE2LjAxMy0uMDQ3LjAxNy0uMDkuMDQzLS4xMzYuMDY0LS4wNzUuMDM0LS4xNTQuMDU3LS4yMzcuMDM0YS41NS41NSAwIDAgMS0uMjMyLS4xNjZjLS4wODYtLjA4OS0uMTc3LS4xNzYtLjI1Ni0uMjctLjA3My0uMDg3LS4wNy0uMTczLS4wOTktLjI3Ni0uMDI3LS4wOTMtLjExNS0uMTI1LS4xNzItLjE5NmEuMTYuMTYgMCAwIDEtLjAwOC0uMTk2Yy4wMjktLjA0NS4wNy0uMDguMDcyLS4xMzdhLjE2LjE2IDAgMCAwLS4wOS0uMTQ0LjA1LjA1IDAgMCAxLS4wMjMtLjA0LjYuNiAwIDAgMSAuMTYzLS40MzdjLjAzMi0uMDMyLjA3MS0uMDU2LjEwMy0uMDg4LjA0My0uMDQ0LjAzNC0uMDg2LjA0My0uMTRhLjEzLjEzIDAgMCAxIC4xMDQtLjEwOGMuMDY2LS4wMTguMTMxLS4wMDcuMTc2LS4wNjkuMDM1LS4wNDYuMDQ2LS4xMS4wNTgtLjE2NS4wMjUtLjExNS4wNS0uMjI5LjE0LS4zMTMuMjIxLS4yMS41NDctLjEyMy44MTgtLjE0MmEuNy43IDAgMCAwIC4yOTMtLjA5Yy4wNTYtLjAyOS4xMTYtLjA2Mi4xODEtLjA2Mi4xMzgtLjAwMy4xNzQuMTE2LjIyOS4yMTYuMDQ2LjA4Ni4xMjEuMDk4LjIwOC4xMjZhLjUuNSAwIDAgMSAuMTYuMDljLjA2Ni4wNTEuMTMuMTMyLjIxNS4xNS4wNDMuMDEuMTItLjAwNS4xNDctLjA0Ny0uMDMxLS4wNzkuMDM0LS4xNi4xMTgtLjE3LjA3Ny0uMDA4LjE2LjAyOC4yMy4wNWwuMjU3LjA3NGMuMTMuMDM5LjI4LjA2Ny4zNzUuMTYzLjA5Ni4wOTUuMTc2LjIxMy4yNTcuMzJxLjEzNS4xNzcuMjQ3LjM2OGMuMDcuMTI1LjExOS4yNTguMTg1LjM4My4wNjkuMTMyLjE4My4yMTIuMjcyLjMyNy4wNjkuMDkuMTExLjI0MS4yMy4yNzcuMTA2LjAzLjIyMy0uMDQ0LjMxNi0uMDgxLjA5LS4wMzUuMTgxLS4wNTguMjczLS4wMmEuMDUuMDUgMCAwIDEgLjAyOS4wNTN6bS0uMDkzIDIuNGExIDEgMCAwIDEtLjEwMi4yNjdjLS4wNTQuMTA0LS4xMi4xOS0uMTQ2LjMwOC0uMDIuMDg3LS4wMzMuMTc4LS4wODIuMjU1LS4wNjEuMDk1LS4yNDcuMTkzLS4zMDQuMDM3LS4wNS0uMTM2LS4wMjYtLjMxLjA3Ni0uNDEyYS40NC40NCAwIDAgMSAuMDczLS4zOGMuMDU3LS4wNzQuMTM1LS4xMDIuMjA1LS4xNjUuMDctLjA2Mi4xMTItLjE0OC4xNTMtLjIzYS4wNDUuMDQ1IDAgMCAxIC4wODUuMDIzYy0uMDA2LjEwMy4wNjIuMTkuMDQzLjI5N3ptLTQuOTU0LTYuNTYxYS4wNC4wNCAwIDAgMSAuMDQ5LS4wMjUuMS4xIDAgMCAxIC4wNjEuMDAzLjA0LjA0IDAgMCAxIC4wMjkuMDI5LjMuMyAwIDAgMSAuMDkxLjA2NWMuMDUuMDU3LjA1MS4xMzguMDYyLjIwOS4wMDkuMDU1LjAyLjEwOS0uMDQyLjEzM3EtLjEzNS4wNDgtLjI3NS4wNjVjLS4wNTYuMDA4LS4xMTQtLjAwMS0uMTM1LS4wNjNzLjAxOS0uMTEuMDU5LS4xNDlhLjE2LjE2IDAgMCAwIC4wNDgtLjA3MmwtLjAwMi0uMDgzYS4yLjIgMCAwIDEgLjAyOS0uMDg2LjEuMSAwIDAgMSAuMDI2LS4wMjd6bS4zNjgtLjA3OWEuNC40IDAgMCAxLS4wMjMtLjI1MmMuMDExLS4wNDguMDM2LS4wODMuMDg4LS4wODYuMTAyLS4wMDYuMTIzLjAyNS4xNjMuMTI0LjA0MS4xMDYuMTMzLjE3OS4xNzQuMjg2YS4zNS4zNSAwIDAgMSAuMDI1LjE2M2MtLjAwMy4wMjgtLjAxMy4wNTItLjAxOC4wODEtLjAxLjA1LjAwMi4wOTMuMDA3LjE0NC4wMS4wOTgtLjA0MS4xMi0uMTIzLjE1LS4wNy4wMjYtLjIyNi4wNzktLjI4Mi0uMDAyLS4wNS0uMDc2LjAyMy0uMjIuMDU3LS4yODguMDQxLS4wNzcuMDY4LS4xMy4wMTItLjIwNmEuNi42IDAgMCAxLS4wOC0uMTE1em03LjI1MyA0LjQ3M2EuMy4zIDAgMCAxIC4wMTguMTQ0cS4wMDUuMDc1LS4wMS4xNDljLS4wMi4wOC0uMTEuMTE5LS4xNzIuMDUxLS4wMzItLjAzNS0uMDM2LS4wODMtLjAzNi0uMTI4cS0uMDAyLS4xMDIgMC0uMjA0IDAtLjAxMi4wMDYtLjAyMS4wMDEtLjAxNi4wMTEtLjAyN2MuMDU1LS4wNi4xNS0uMDMzLjE4My4wMzZ6bS0zLjgxMi02Ljk1NmMuMTEyLS4xMzMuMjMtLjI2LjM0NS0uMzkxbC4xNzItLjE5NmMuMDQ2LS4wNTIuMDg5LS4xMTIuMTQ2LS4xNTIuMDc3LS4wNTQuMTg4LS4wNi4yMy4wMzdzLS4wMTkuMTktLjA5Ni4yNDNjLS4xMzYuMDk1LS41MDIuNDItLjM0OS41OTYuMDU2LjA2MyAwIC4yNC0uMDMzLjI1My0uMDI0LjA1Mi0uMTU5LjA0LS4xNTUuMDI4LS4wOTEtLjAyMi0uMTAyLS4wMjQtLjE3Mi0uMDkyLS4wOS0uMDg1LS4xNzgtLjIxNi0uMDg4LS4zMjZ6IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmYiIHN0cm9rZS13aWR0aD0iLjUiLz48cGF0aCBkPSJtMjAuNzIgMTIuODI4LS4wMDIuMTc5di4wMzhsLS4wMDYuMTUzcS0uMDAzLjAzNi0uMDA0LjA3M2E2IDYgMCAwIDEtLjAxNi4yMzNxLS4wMDIuMDEtLjAwMi4wMjFhOCA4IDAgMCAxLS4wNzQuNTg3bC0uMDA2LjAzNS0uMDI4LjE2LS4wMTMuMDY2LS4wMTcuMDg0LS4wNDMuMTkzLS4wMy4xMTUtLjAxMS4wNDlhOCA4IDAgMCAxLS4xNDguNDk4di4wMDJsLS4wNTkuMTczYTEuNSAxLjUgMCAwIDEtLjMyMi0uNzczYy0uMDItLjE0My0uMjMtLjM0NS0uMjg1LS40MS0uMDQtLjA0Ni0uMDU0LS4xMTUtLjA4LS4xN2EyIDIgMCAwIDAtLjExMS0uMTkyYy0uMDQ3LS4wNjktLjA5Ni0uMTYyLS4xODktLjE1YTEuMyAxLjMgMCAwIDAtLjM5OC4yMjJjLS4wNjMuMDYyLS4xNC4xLS4xODguMTc3YS42LjYgMCAwIDAtLjA3NS4yMTZjLS4wNS4yNTQtLjAzNC41OTItLjMwOC43MjNhLjA0Ni4wNDYgMCAwIDEtLjA2Mi0uMDE2IDQuNiA0LjYgMCAwIDEtLjMwOS0uNjY4Yy0uMDYyLS4xODEtLjE1NC0uNTIzLS4xNTgtLjQ5N2EuMDQuMDQgMCAwIDEtLjAzMi4wMzJjLS4wOTkuMDEzLS4xNi0uMDQzLS4yMTQtLjEyMS0uMDczLS4xMS0uMTM3LS4yMjYtLjIwMy0uMzRoLS4wMDdsLS40NDcuMDQ4Yy0uMDk1LjAxLS4xODguMDEyLS4yNjctLjA0OC0uMDQ3LS4wMzUtLjA1LjI1My4xMzUuMjlhLjA0NS4wNDUgMCAwIDEgLjAzMS4wNTZjLS4yMTMuNTMxLS43OTcuNjg3LTEuMzA0Ljc5OGEuMDQ2LjA0NiAwIDAgMS0uMDU3LS4wNDRjLS4wMjEtLjIyNS0uMjY0LS4zNTgtLjM1OC0uNTUzLS4wNTctLjExNy0uMDg4LS4yNDItLjE1Mi0uMzU3LS4wNTMtLjA5NC0uMTg1LS4zMjMtLjMxOC0uM2EuMDUuMDUgMCAwIDEtLjA1NS0uMDNjLS4wMzMtLjEyNi0uMi0uMi0uMTUtLjM1LjAyNS0uMDc1LjEtLjEzLjE0My0uMTk1LjA0OC0uMDczLS4yNTItLjI1Mi0uNDIyLS4yNTctLjEyLS4wMDItLjIxOS0uMDItLjI2NC0uMTQ0LS4wMi0uMDUyLS4wMi0uMTEtLjA0LS4xNjEtLjAxNi0uMDQyLS4wNzctLjE0LS4xMjgtLjA1NC0uMDE2LjAyNS0uMDAzLjA4NCAwIC4xMTEuMDA5LjA4LjAwOC4xOS0uMDc1LjIzNi0uMDk4LjA1NC0uMTY3LS4wNTEtLjE5Ny0uMTI4cy0uMDQtLjE2MS0uMDc2LS4yMzZjLS4wMzgtLjA3OS0uMTA3LS4xMjYtLjE3Ni0uMTc2bC0uMjI2LS4xNjNjLS4wMTMtLjAxLS4wOS0uMDgtLjEwNC0uMDc1LS4wNTcuMDE5LjAwNi4wNy4wMjIuMDg5LjExLjEyNS4yNDUuMjI1LjM5Ni4yOTRhLjA0Ni4wNDYgMCAwIDEtLjAxLjA4M2MtLjA3Mi4wMTMtLjA4OS4xMDYtLjExNi4xNjRhLjI2LjI2IDAgMCAxLS4xMDguMTIzLjI2LjI2IDAgMCAxLS4zMTItLjA1LjA0Ni4wNDYgMCAwIDEgLjAzMi0uMDc3cS4wNDUgMCAuMDktLjAxMmEuMS4xIDAgMCAwIC4wNy0uMDQ0bC0uMDI1LS4wNzVjLS4wMjUtLjAyMS0uMDg4LS4wMTgtLjEyLS4wMzktLjA2NS0uMDQyLS4wOTgtLjExNi0uMTI3LS4xODRhLjQuNCAwIDAgMC0uMDctLjEyOC4yLjIgMCAwIDAtLjA3My0uMDVjLS4wNTEtLjAxNC0uMDY1LjAyMy0uMDk0LjA1NS0uMDQuMDQ1LS4wODQuMDg3LS4xNDguMDU4LS4wNi0uMDI3LS4wODUtLjEtLjA5LS4xNi0uMDAyLS4wMjQuMDA3LS4xNC0uMDE2LS4xNTMtLjAxNi0uMDA4LS4wMjMuMDg0LS4wMjMuMDkzIDAgLjA1NC4wMDMuMTE4LS4wMy4xNjVhLjEuMSAwIDAgMS0uMDUuMDQyLjEuMSAwIDAgMS0uMDM0LjAwN2wuMDI5LjAxNmEuMDQ2LjA0NiAwIDAgMSAwIC4wNzdxLS4xMDYuMDc1LS4xOTEuMTczYy0uMDU0LjA2Ny0uMDYyLjEzOC0uMDkzLjIxNC0uMDQ3LjExNC0uMjI2LjE1LS4zMzUuMTUtLjEzMy4wMDQtLjIzNi0uMDgtLjI4NS0uMi0uMDU1LS4xMzYtLjAyNC0uMjgyLjAxNC0uNDE5aC0uMDI1Yy0uMDU4LS4wMDItLjA1OC0uMDkzIDAtLjA5cS4xNDQuMDA4LjI4Ny0uMDE2Yy4wNzctLjAxMy4xNzgtLjAyOC4yMzctLjA4Mi4wOTItLjA4My4wMDUtLjE2LS4wNTctLjIyMWwtLjE5Mi0uMTlhLjA0Ni4wNDYgMCAwIDEgLjAzMi0uMDc2Yy4xMjIgMCAuMjQ3LS4wMDIuMzY0LS4wNC4xNC0uMDQ2LjIwNS0uMTQuMjY0LS4yNjguMDg5LS4xOTQuMjc1LS4zMTguNDg1LS4yNTlhLjA0LjA0IDAgMCAxIC4wMzYuMDA2Yy4wNTQuMDQuMTA0LjA2OC4xNjUuMDI1LjAyLS4wMTYuMDM2LS4wMzguMDU5LS4wNTNhLjQuNCAwIDAgMSAuMTctLjA1M2MuMDctLjAxLjE0NC0uMDA5LjIxLS4wMzIuMTE0LS4wNC4xMzQtLjEzMi4xMTYtLjIzOC0uMDI0LS4xNC4wNjItLjIzLjE5Ni0uMjU1LjA4NS0uMDE2LjE3MS0uMDA5LjI1NC0uMDM4YS40NC40NCAwIDAgMCAuMTczLS4xMTUuNjUuNjUgMCAwIDAtLjQzNC4wNTJjLS4wNDUuMDIyLS4wODcuMDUyLS4xMzkuMDMxYS4yLjIgMCAwIDEtLjA5Ni0uMTA2LjM3LjM3IDAgMCAxIC4wMDUtLjI5MS42LjYgMCAwIDEgLjA4LS4xNGMuMDM4LS4wNDguMDk2LS4xMDIuMTA3LS4xNi4wMTItLjA1Ny0uMDM0LS4xMTgtLjA5Ni0uMDg2YS4yLjIgMCAwIDAtLjA3Mi4wODcgMSAxIDAgMCAxLS4wODYuMTU3Yy0uMDQxLjA1Ni0uMDk0LjEwNC0uMTMuMTY0LS4wNDguMDgxLS4wNC4xNDguMDA0LjIyOC4wNjIuMTEuMDEuMTktLjAxLjMwNy0uMDE4LjEwNS0uMDQuMjA4LS4xNDMuMjYtLjA3OS4wNC0uMTcuMDIyLS4yMDktLjA2LS4wMjYtLjA1NS0uMDI0LS4xMTgtLjAzOS0uMTc2YS42LjYgMCAwIDAtLjA1OC0uMTQzYy0uMDc4LjA5OS0uMTM0LjI0NS0uMjguMjQtLjE1OC0uMDA1LS4yNTItLjIwMS0uMjgzLS4zMzQtLjAzNi0uMTU4LjA0LS4yNjYuMTc2LS4zMzguMTcyLS4wOTIuMjktLjIxLjQxLS4zNjNhNiA2IDAgMCAwIC4zNzQtLjUxM2MuMDgzLS4xMy4xODMtLjI0NS4zNTMtLjIzLjE4Mi4wMTcuMzUuMTQuNTIyLjE5NS4xNS4wNDYuMzI4LjA2LjQ1Ni4xNTcuMDQ2LjAzNi4xMDIuMDg5LjA4LjE1MWEuMi4yIDAgMCAxLS4xMS4xMDZjLS4xNC4wNTctLjI2NC0uMDItLjM5OS0uMDVhLjM5LjM5IDAgMCAwIC4zMDUuMjM2LjMuMyAwIDAgMCAuMTI0LS4wMDVjLjA2Ni0uMDE3LjA4OC0uMDczLjExNS0uMTNsLjEzLS4yNzVjLjAyMy0uMDQ2LjEwMS0uMDEzLjA4My4wMzVsLS4wMDUuMDF2LjAwMnEtLjAyLjA2LjA5LjA1NmwuMDE4LS4wMjdhLjMuMyAwIDAgMCAuMDIyLS4wNjUuNC40IDAgMCAxIC4wNDQtLjA5NC4zNC4zNCAwIDAgMSAuMTYtLjExM2MuMTg4LS4wNzMuNDA3LS4wOTcuNjA4LS4xMjguMDAyLS4wODYuMDc2LS4xNDEuMTY2LS4xMzhhMSAxIDAgMCAxIC4xOTcuMDQ0cy4wNjItLjE4Ni4wMS0uMzA0Yy0uMDM3LS4wODMtLjA1MS0uMTkzLjAzNy0uMjUuMDk2LS4wNjUuMTg4LjAyNy4yMy4xMDguMDM0LjA2Ni4yNDMuMDE5LjMzNC0uMDA4YS40LjQgMCAwIDEtLjAxMS0uMTE1LjA0Ni4wNDYgMCAwIDEgLjA2OC0uMDM5Yy4wOTcuMDU3LjEwNi0uMDQzLjEyLS4xOC4wMTQtLjEyMS4yMi0uMzkyLjI4Ni0uNDYzLjExLS4xMTguMjc5LS4xODguNDI1LS4yNDhxLjA2Ny0uMDI4LjEzNS0uMDU0Yy4wNTktLjAyMi4xMDYtLjA0Ni4xMDgtLjExMi4wMDItLjA1MS0uMDEtLjExLjAxOS0uMTU2YS4xLjEgMCAwIDEgLjA5My0uMDU0bC4yNzIuMjMuMDA0LjAwMi4xMy4xMTguMDAzLjAwM3EuMDY2LjA2LjEyOS4xMjJsLjA1Ny4wNThhOCA4IDAgMCAxIDEuMjggMS42NTRsLjAwMi4wMDRxLjA0OC4wODEuMDkxLjE2MmwuMDA0LjAwNi4wODYuMTYxLjAwNS4wMS4wOC4xNi4wMDYuMDEyLjA3Ni4xNi4wMDcuMDE1cS4wMzYuMDc5LjA3LjE1OWwuMDA4LjAxOC4wNjUuMTU3LjAwOS4wMjMuMDYuMTU1LjAxLjAyNi4wNTQuMTU0LjAxLjAzLjA1LjE1Mi4wMTEuMDM0LjA0NS4xNDkuMDExLjAzOC4wNC4xNDcuMDEyLjA0My4wMzUuMTQ0LjAxMi4wNDcuMDMuMTQyLjAxMi4wNTEuMDI3LjE0LjAxLjA1NXEuMDEzLjA2Ny4wMjQuMTM3bC4wMS4wNi4wMTkuMTM0LjAwOC4wNjMuMDE2LjEzNS4wMDcuMDY0LjAxMi4xMzUuMDA2LjA2Ni4wMS4xNDEuMDAzLjA2MXEuMDA1LjA3Ni4wMDYuMTUzbC4wMDIuMDV6IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmYiIHN0cm9rZS13aWR0aD0iLjUiLz48L3N2Zz4=";

  const Cast = Scratch.Cast;

  const TO_RAD = Math.PI / 180;
  const MILE_TO_KM = 1.609344;
  const proxy = "https://api.codetabs.com/v1/proxy/?quest=";
  const MOVEMENT_THRESHOLD_DEGREES = 5 * 10 ** -5; // ~ 5.5 meters
  const options = { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 };
  let watcherID = null;
  let lastLatitude = null;
  let lastLongitude = null;

  class SPgeolocation {
    getInfo() {
      return {
        id: "SPgeolocation",
        name: "Geolocation",
        color1: "#029fe8",
        menuIconURI,
        blocks: [
          {
            opcode: "isAvailiable",
            blockType: Scratch.BlockType.BOOLEAN,
            text: "user allows geolocation?",
            disableMonitor: true
          },
          {
            opcode: "getLocation",
            blockType: Scratch.BlockType.REPORTER,
            text: "get [TYPE]",
            arguments: {
              TYPE: { type: Scratch.ArgumentType.STRING, menu: "TYPES" }
            }
          },
          {
            opcode: "getCountryName",
            blockShape: Scratch.BlockShape.SQUARE, // Desktop fork (section 321): type shapes, a country name, error text or empty
            blockType: Scratch.BlockType.REPORTER,
            text: "get country name from code [CODE]",
            arguments: {
              CODE: { type: Scratch.ArgumentType.STRING, defaultValue: "CA" }
            }
          },
          "---",
          {
            opcode: "calculateDistance",
            blockType: Scratch.BlockType.REPORTER,
            text: "distance from lat [LAT1] long [LONG1] to lat [LAT2] long [LONG2] in [UNIT]",
            arguments: {
              UNIT: { type: Scratch.ArgumentType.STRING, menu: "UNITS" },
              LAT1: { type: Scratch.ArgumentType.NUMBER, defaultValue: 0 },
              LAT2: { type: Scratch.ArgumentType.NUMBER, defaultValue: 10 },
              LONG1: { type: Scratch.ArgumentType.NUMBER, defaultValue: 0 },
              LONG2: { type: Scratch.ArgumentType.NUMBER, defaultValue: 10 }
            }
          },
          "---",
          {
            opcode: "whenLocationChanged",
            blockType: Scratch.BlockType.EVENT,
            text: "when location changed",
            isEdgeActivated: false
          },
          {
            opcode: "startWatching",
            blockType: Scratch.BlockType.COMMAND,
            text: "start watching position"
          },
          {
            opcode: "stopWatching",
            blockType: Scratch.BlockType.COMMAND,
            text: "stop watching position"
          },
          {
            opcode: "isWatching",
            blockType: Scratch.BlockType.BOOLEAN,
            text: "watching position?",
            disableMonitor: true
          },
          "---",
          {
            opcode: "setTimeoutTo",
            blockType: Scratch.BlockType.COMMAND,
            text: "set timeout to [SECONDS] seconds",
            arguments: {
              SECONDS: { type: Scratch.ArgumentType.NUMBER, defaultValue: 10 }
            }
          },
          {
            opcode: "getTimeout",
            blockType: Scratch.BlockType.REPORTER,
            text: "get timeout",
            disableMonitor: true
          },
          {
            opcode: "setAccuracy",
            blockType: Scratch.BlockType.COMMAND,
            text: "set accuracy to [ACCURACY]",
            arguments: {
              ACCURACY: { type: Scratch.ArgumentType.STRING, menu: "ACCURACY" }
            }
          },
          {
            opcode: "isHighAccuracy",
            blockType: Scratch.BlockType.BOOLEAN,
            text: "is high accuracy?",
            disableMonitor: true
          },
          { blockType: Scratch.BlockType.LABEL, text: "These are Unreliable" },
          {
            opcode: "getOthers",
            blockType: Scratch.BlockType.REPORTER,
            text: "get [TYPE]",
            arguments: {
              TYPE: { type: Scratch.ArgumentType.STRING,  menu: "TYPES2" }
            }
          }
        ],
        menus: {
          TYPES: {
            acceptReporters: false /* Desktop fork (section 265): only its own items work */,
            items: ["latitude", "longitude", { text: "accuracy (meters)", value: "accuracy" }]
          },
          TYPES2: {
            acceptReporters: false /* Desktop fork (section 265): only its own items work */,
            items: ["altitude", "speed"]
          },
          UNITS: ["miles", "kilometers"],
          ACCURACY: {
            acceptReporters: false /* Desktop fork (section 265): only its own items work */,
            items: ["high", "low"]
          }
        }
      };
    }

    // Block Funcs
    _supported() {
      return Cast.toBoolean(navigator.geolocation);
    }

    // supported, allowed by the project and not blocked in the browser (Electron apps have no location service)
    async isAvailiable() {
      if (!this._supported() || navigator.userAgent.includes("Electron")) return false;
      if (!await Scratch.canGeolocate()) return false;
      const permission = await navigator.permissions.query({ name: "geolocation" });
      return permission.state !== "denied";
    }

    async _locationInfo(option) {
      if (!await Scratch.canGeolocate()) return "";
      if (!this._supported()) return "Geolocation isn't supported";

      const validOptions = ["latitude", "longitude", "accuracy", "altitude", "speed"];
      if (validOptions.indexOf(option) === -1) return "";

      try {
        const position = await new Promise((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, options);
        });

        return position.coords[option] ?? "";
      } catch (e) {
        return "Error: " + e.message;
      }
    }
    async getLocation(args) { return await this._locationInfo(args.TYPE) }
    async getOthers(args) { return await this._locationInfo(args.TYPE) }

    // Watching the position
    _updatePosition(coords) {
      const moved =
        lastLatitude === null || lastLongitude === null ||
        Math.abs(lastLatitude - coords.latitude) >= MOVEMENT_THRESHOLD_DEGREES ||
        Math.abs(lastLongitude - coords.longitude) >= MOVEMENT_THRESHOLD_DEGREES;
      lastLatitude = coords.latitude;
      lastLongitude = coords.longitude;
      if (moved) Scratch.vm.runtime.startHats("SPgeolocation_whenLocationChanged");
    }

    async startWatching() {
      if (watcherID !== null || !await this.isAvailiable()) return;
      watcherID = navigator.geolocation.watchPosition(
        (position) => this._updatePosition(position.coords),
        (error) => console.warn(error),
        options
      );
    }

    stopWatching() {
      if (watcherID === null) return;
      navigator.geolocation.clearWatch(watcherID);
      watcherID = null;
    }

    isWatching() { return watcherID !== null }

    setTimeoutTo(args) { options.timeout = Cast.toNumber(args.SECONDS) * 1000 }
    getTimeout() { return options.timeout / 1000 }
    setAccuracy(args) { options.enableHighAccuracy = Cast.toString(args.ACCURACY) === "high" }
    isHighAccuracy() { return options.enableHighAccuracy }

    async getCountryName(args) {
      const url = `${proxy}https://api.first.org/data/v1/countries?q=${args.CODE}`;
      if (!await Scratch.canFetch(url)) return "";
      try {
        const response = await Scratch.fetch(url);
        const data = await response.json();
        return data.data[args.CODE].country ?? "Invalid Country Code";
      } catch { return "" }
    }

    calculateDistance(args) {
      const radlat1 = Cast.toNumber(args.LAT1) * TO_RAD;
      const radlat2 = Cast.toNumber(args.LAT2) * TO_RAD;
      const theta = Cast.toNumber(args.LONG1) - Cast.toNumber(args.LONG2);
      const radtheta = theta * TO_RAD;
      let dist =
        Math.sin(radlat1) * Math.sin(radlat2) +
        Math.cos(radlat1) * Math.cos(radlat2) * Math.cos(radtheta);
      // Desktop fork: the angle (radians) is turned into degrees for the 60 nautical miles per degree below;
      // it was multiplied by TO_RAD, giving about 0.0003 of the real distance. Clamped: rounding can go past 1.
      dist = Math.acos(pmMathUtil.clamp(dist, -1, 1));
      dist *= 180 / Math.PI;
      dist = dist * 60 * 1.1515;

      if (args.UNIT === "kilometers") dist *= MILE_TO_KM;
      return dist;
    }
  }

  Scratch.extensions.register(new SPgeolocation());
})(Scratch);
});
