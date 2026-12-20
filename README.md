# PortalTab

PortalTab is a physics ball that lives in two browser windows. You throw it around, and when two windows sit side by side the ball leaves one at the shared edge and arrives in the other with the same speed and direction. It is plain HTML, CSS and JavaScript with no libraries, built for Task 03 of Script Wars 2026.

Live demo: https://task3-scriptwars.pages.dev

![Two windows side by side with the ball crossing the portal edge](screenshot.png)

The screenshot is two window captures placed next to each other, the right window sitting lower than the left one to show the vertical alignment.

## Running it

Open the live demo in a browser window, then open the same address in a second window. Drag the two windows next to each other so their edges touch, with the first window on the left or the right, it does not matter. The HUD in the top left of each window shows its ID and whether it has found the other window. When the windows are side by side the shared edges glow red over the part where they overlap vertically. Drag the ball and let go to throw it. Press Spawn or the R key to put a new ball in the window you are using.

The windows only need to be the same site in the same browser. If you run it locally, serve the folder over http, for example with `python3 -m http.server`, because BroadcastChannel does not share between pages opened from `file://`.

## Files

`index.html`, `style.css`, `script.js`, `README.md` and `screenshot.png`, all in one folder. Nothing is installed or built.

## Answers

**What exact values are you sending over BroadcastChannel when the ball crosses over? If Window B is placed slightly lower than Window A on my screen, show me where you adjust the ball's y position so it lines up.**

When the ball crosses, the sending window posts a single message of type `handoff` with these fields: `to` (the ID of the other window), `hid` (a fresh `crypto.randomUUID()` for this one crossing), `side` (`r` if it left through the right edge, `l` for the left), `sy` (the y of the ball's centre in screen coordinates), `vx`, `vy` and `r`. The x position is not sent, because the ball always enters at the matching edge of the other window.

Every window works out where its viewport sits on the desktop with `getBounds()`, following the pattern from the brief. The vertical offset of the browser chrome is `outerHeight - innerHeight`, and it is added to `screenY`, so the y it returns is the top of the page content and not the top of the window frame.

```js
function getBounds() {
  const chromeOffsetY = window.outerHeight - window.innerHeight;
  return {
    x: window.screenX,
    y: window.screenY + chromeOffsetY,
    w: window.innerWidth,
    h: window.innerHeight
  };
}
```

The sender converts the ball's local y to screen y by adding its own bounds, and the receiver converts it back by subtracting its own bounds. The difference between the two windows' heights on the desktop is absorbed in that round trip, which is the adjustment the question asks about.

```js
// in handOff(), sending window
const mine = getBounds();
send({ type: 'handoff', to: partnerId, hid: crypto.randomUUID(), side,
       sy: mine.y + ball.y, vx: ball.vx, vy: ball.vy, r: ball.r });

// in receiveHandoff(), receiving window
const mine = getBounds();
const y = m.sy - mine.y;
ball = {
  x: m.side === 'r' ? 0 : mine.w,
  y: Math.min(Math.max(y, m.r), mine.h - m.r),
  vx: m.vx, vy: m.vy, r: m.r
};
```

If the ball leaves A at screen y 330 and B's content starts at screen y 120, it appears in B at y 210, which is the same spot on the desktop. The final clamp only keeps the ball inside the new window.

Each window also sends its bounds every 100 ms, and immediately when `screenX`, `screenY` or its size changes, so each window knows where the other one is. The portal edge only opens over the vertical range where the two windows overlap, and the ball bounces off the rest of that edge as a normal wall.

While the ball is overlapping the portal edge, the sending window also posts a `ghost` message with the ball's screen position on every frame. The other window draws that circle, so the ball is visible in both windows during the crossing and does not blink out for a moment.

**Walk me through the exact frame where the ball hits the portal edge. How do you stop the first window from sending multiple handoff messages and spawning duplicate balls?**

Each frame, `step()` moves the ball by its velocity times the delta time, applies the top and bottom walls, and then checks the sides. The handoff test is the first thing checked on the sides:

```js
const openRight = inSpan(portals.r, b.y);
const openLeft = inSpan(portals.l, b.y);

if (openRight && b.vx > 0 && b.x >= w) return handOff('r');
if (openLeft && b.vx < 0 && b.x <= 0) return handOff('l');
```

So the handoff happens on the first frame where the centre of the ball reaches the edge, the ball is moving toward that edge, and its y is inside the overlap range of the two windows. If any of those is false, the ball takes the normal wall bounce instead.

Duplicates are prevented in three ways. First, `handOff()` sets `ball = null` in the same function that posts the message, so on the next frame there is no ball left in the sender to cross again. Only one message can be sent per ball because the ball stops existing before the next frame runs. Second, the receiver stores each `hid` in a set and ignores a message it has already seen, and it also ignores any message whose `to` is not its own ID. Third, the ball is placed in the receiver moving away from the edge it came in through, and the crossing test requires the ball to be moving toward the edge, so it cannot bounce straight back into a second handoff. The Spawn button and the R key send a `clear` message to the other window, so there is never more than one ball.

## Heartbeat

The 100 ms bounds message doubles as the heartbeat. A window that has not been heard from for 1.5 seconds is dropped from the list of peers, the portal edge fades back to a solid wall, and the HUD goes back to SOLO. Closing a window also sends a `bye` message from the `beforeunload` handler, which cancels the animation frame and the timer and closes the channel, so a normal close is noticed straight away and a crash is noticed by the timeout.

Only the two oldest open windows pair with each other. A third window stays solo.

## Physics

The ball moves with delta time from `requestAnimationFrame`, capped at 50 ms so a stalled tab does not teleport it. It has no gravity, a wall bounce of 0.92 and a light air drag, so it slowly comes to rest. A throw uses the pointer movement from the last 80 ms before release, so holding still before letting go drops the ball instead of throwing it.
