DoneLog logo pack (option c: monochrome checkbox with a blue "logged" dash)

Mark colours: white #F3F5F9, accent dash #4C93FF (dark) / #1962CF (on light), tile #0E1117.

logo-tile.svg                      Full icon tile with faint edge. Master for stores, README, social.
logo-mark-on-dark.svg              Mark only, for dark surfaces (sidebar brand row, login on Near-black/Charcoal, Paper sidebar).
logo-mark-on-light.svg             Mark only, dark ink + darker blue dash, for light surfaces.
favicon.svg, favicon-32/16.png     Larger mark inside the tile for tiny sizes.
icon-512.png, icon-192.png         Raster exports of the tile (web manifest / stores).
android-adaptive-foreground.svg    Transparent mark, scaled to sit inside the adaptive-icon safe zone.
android-adaptive-background.svg    Solid #0E1117.
android-monochrome.svg             Single-colour mark for Android 13+ themed icons (dash included, one colour).

Flutter: use flutter_launcher_icons with adaptive_icon_background (#0E1117), adaptive_icon_foreground (PNG exported from the foreground SVG at 1024x1024),
adaptive_icon_monochrome (PNG from the monochrome SVG). Use the same foreground for the Android 12+ splash icon.
Wordmark: set "DoneLog" as text in Instrument Sans Bold next to the mark; do not bake it into an image.
