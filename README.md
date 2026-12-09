# Harfio

Fixes Hebrew ⇄ English typed in the wrong keyboard. Free beta for Mac and Windows.

- Website: https://reverseai.vercel.app
- Download (picks Mac or Windows): https://reverseai.vercel.app/get

## Cancel link (/manage)

`/manage` (the "Cancel subscription" links on the site) redirects to Polar's customer portal through `vercel.json`. It points to the **sandbox** portal (`https://sandbox.polar.sh/typeslipe/portal`); for production, change that one `destination` line to the live Polar portal.
