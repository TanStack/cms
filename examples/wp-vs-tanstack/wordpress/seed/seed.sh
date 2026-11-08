#!/usr/bin/env bash
# Seed the "Summit Home Services" demo site into a fresh WordPress install.
# Runs inside the wordpress:cli container (see docker-compose.yml `wpcli` service):
#   docker compose run --rm wpcli bash /seed/seed.sh
#
# Idempotent: re-running wipes the demo pages/posts/menus and rebuilds them,
# so the site stays deterministic for UI/perf comparison.
set -euo pipefail

# uid 33 (www-data) has no home; point WP-CLI's cache somewhere writable.
export HOME=/tmp
export WP_CLI_CACHE_DIR=/tmp/.wp-cli-cache

SITE_URL="http://localhost:${WP_PORT:-8080}"
SITE_TITLE="Summit Home Services"
SITE_TAGLINE="Heating, Cooling & Plumbing done right — since 2004"
CONTENT=/seed/content

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

# ---------------------------------------------------------------------------
# 1. Core install
# ---------------------------------------------------------------------------
if ! wp core is-installed 2>/dev/null; then
  say "Installing WordPress core"
  wp core install \
    --url="$SITE_URL" \
    --title="$SITE_TITLE" \
    --admin_user="${WP_ADMIN_USER:-admin}" \
    --admin_password="${WP_ADMIN_PASSWORD:-admin}" \
    --admin_email="${WP_ADMIN_EMAIL:-admin@example.com}" \
    --skip-email
else
  say "WordPress core already installed — updating options"
  wp option update home "$SITE_URL"
  wp option update siteurl "$SITE_URL"
fi

wp option update blogname "$SITE_TITLE"
wp option update blogdescription "$SITE_TAGLINE"
wp option update timezone_string "America/Denver"
wp rewrite structure '/%postname%/' --hard >/dev/null
wp rewrite flush --hard >/dev/null

# ---------------------------------------------------------------------------
# 2. Theme — Astra (the archetypal WordPress SMB theme)
# ---------------------------------------------------------------------------
say "Installing + activating Astra theme"
wp theme install astra --activate

# Fixed brand design (Astra Customizer): deep-blue primary + warm-orange accent,
# Poppins headings + Inter body. The site's look is driven from the theme here,
# not reverse-engineered per block.
wp option patch update astra-settings 'theme-color' '#1e3a8a' 2>/dev/null || true
wp option patch update astra-settings 'link-color' '#1e3a8a' 2>/dev/null || true
wp option patch update astra-settings 'text-color' '#475569' 2>/dev/null || true
wp option patch update astra-settings 'body-font-family' 'Inter' 2>/dev/null || true
wp option patch update astra-settings 'body-font-weight' 'normal' 2>/dev/null || true
wp option patch update astra-settings 'headings-font-family' 'Poppins' 2>/dev/null || true
wp option patch update astra-settings 'headings-font-weight' '700' 2>/dev/null || true

# Additional CSS (Customizer) — loads the Google fonts and sets base typography
# colors. Guarantees the fonts render regardless of Astra's font-enqueue path.
if [ -f /seed/custom.css ]; then
  say "Applying Additional CSS (fonts + base colors)"
  wp eval 'wp_update_custom_css_post(file_get_contents("/seed/custom.css"));' 2>/dev/null || true
fi

# ---------------------------------------------------------------------------
# 3. Plugins — Contact Form 7 for the lead/quote form
# ---------------------------------------------------------------------------
say "Installing Contact Form 7"
# The newest CF7 declares a WordPress requirement that outruns 6.x, so pin a
# release that installs cleanly on WP 6.7. Best-effort: the contact page falls
# back to a static form if CF7 can't be installed.
CF7_OK=0
if wp plugin install contact-form-7 --version=5.9.8 --activate 2>/dev/null; then
  CF7_OK=1
elif wp plugin install contact-form-7 --activate 2>/dev/null; then
  CF7_OK=1
fi

if [ "$CF7_OK" = "1" ]; then
  # Reconfigure CF7 form #1 into a quote-request form.
  CF7_ID=$(wp post list --post_type=wpcf7_contact_form --field=ID --posts_per_page=1 2>/dev/null | head -1 || true)
  if [ -n "${CF7_ID:-}" ]; then
    wp post update "$CF7_ID" --post_title="Request a Free Quote" >/dev/null
  fi
  CF7_SHORTCODE="[contact-form-7 id=\"${CF7_ID:-1}\" title=\"Request a Free Quote\"]"
else
  say "Contact Form 7 unavailable — using a static fallback form"
  CF7_SHORTCODE='<!-- wp:html -->
<form class="wp-block-cf7-fallback" method="post" action="#" style="display:grid;gap:14px">
  <label style="display:grid;gap:4px;font-weight:600">Name<input type="text" name="name" required style="padding:10px;border:1px solid #cbd5e1;border-radius:8px"></label>
  <label style="display:grid;gap:4px;font-weight:600">Email<input type="email" name="email" required style="padding:10px;border:1px solid #cbd5e1;border-radius:8px"></label>
  <label style="display:grid;gap:4px;font-weight:600">Phone<input type="tel" name="phone" style="padding:10px;border:1px solid #cbd5e1;border-radius:8px"></label>
  <label style="display:grid;gap:4px;font-weight:600">How can we help?<textarea name="message" rows="5" required style="padding:10px;border:1px solid #cbd5e1;border-radius:8px"></textarea></label>
  <button type="submit" style="padding:12px 18px;background:#1e3a8a;color:#fff;font-weight:700;border:0;border-radius:8px;cursor:pointer">Request a Free Quote</button>
</form>
<!-- /wp:html -->'
fi

# ---------------------------------------------------------------------------
# 4. Clean out WordPress default content + any prior demo content
# ---------------------------------------------------------------------------
say "Removing default + prior demo content"
# Default "Hello world!" post and "Sample Page".
wp post delete $(wp post list --post_type=post --post_status=any --field=ID 2>/dev/null) --force 2>/dev/null || true
wp post delete $(wp post list --post_type=page --post_status=any --field=ID 2>/dev/null) --force 2>/dev/null || true

# ---------------------------------------------------------------------------
# 5. Categories for the blog
# ---------------------------------------------------------------------------
say "Creating categories"
wp term create category "HVAC Tips" --slug=hvac-tips 2>/dev/null || true
wp term create category "Plumbing" --slug=plumbing 2>/dev/null || true
wp term create category "Seasonal" --slug=seasonal 2>/dev/null || true

# ---------------------------------------------------------------------------
# 6. Pages
# ---------------------------------------------------------------------------
say "Creating pages"
mkpage() { # mkpage <slug> <title> <file>
  local slug="$1" title="$2" file="$3"
  wp post create "$file" \
    --post_type=page --post_status=publish \
    --post_title="$title" --post_name="$slug" \
    --porcelain
}

# Inject the CF7 shortcode (or static fallback) into the contact page. The token
# sits on its own line, so swap that line for the shortcode file verbatim — no
# sed escaping headaches with multi-line HTML or `#`/`&` characters.
CONTACT_TMP=$(mktemp)
CF7_FILE=$(mktemp)
printf '%s\n' "$CF7_SHORTCODE" > "$CF7_FILE"
awk -v f="$CF7_FILE" '
  index($0, "__CF7_SHORTCODE__") { while ((getline line < f) > 0) print line; next }
  { print }
' "$CONTENT/contact.html" > "$CONTACT_TMP"
rm -f "$CF7_FILE"

HOME_ID=$(mkpage home "Home" "$CONTENT/home.html")
SERVICES_ID=$(mkpage services "Services" "$CONTENT/services.html")
ABOUT_ID=$(mkpage about "About" "$CONTENT/about.html")
REVIEWS_ID=$(mkpage reviews "Reviews" "$CONTENT/reviews.html")
CONTACT_ID=$(mkpage contact "Contact" "$CONTACT_TMP")
BLOG_ID=$(mkpage blog "Blog" "$CONTENT/blog.html")
rm -f "$CONTACT_TMP"

# Front page = Home, posts page = Blog.
wp option update show_on_front page
wp option update page_on_front "$HOME_ID"
wp option update page_for_posts "$BLOG_ID"

# ---------------------------------------------------------------------------
# 7. Blog posts
# ---------------------------------------------------------------------------
say "Creating blog posts"
mkpost() { # mkpost <slug> <title> <category> <file>
  local slug="$1" title="$2" cat="$3" file="$4"
  local id
  id=$(wp post create "$file" \
    --post_type=post --post_status=publish \
    --post_title="$title" --post_name="$slug" --porcelain)
  wp post term set "$id" category "$cat" >/dev/null 2>&1 || true
}
mkpost "furnace-wont-turn-on" "Furnace Won't Turn On? 5 Things to Check First" "HVAC Tips" "$CONTENT/post-furnace.html"
mkpost "lower-summer-cooling-bills" "7 Ways to Lower Your Summer Cooling Bills" "Seasonal" "$CONTENT/post-cooling.html"
mkpost "signs-you-need-a-new-water-heater" "6 Signs You Need a New Water Heater" "Plumbing" "$CONTENT/post-waterheater.html"

# ---------------------------------------------------------------------------
# 8. Primary navigation menu
# ---------------------------------------------------------------------------
say "Building the primary menu"
wp menu delete primary 2>/dev/null || true
wp menu create "Primary" >/dev/null
wp menu item add-post primary "$HOME_ID" >/dev/null
wp menu item add-post primary "$SERVICES_ID" >/dev/null
wp menu item add-post primary "$ABOUT_ID" >/dev/null
wp menu item add-post primary "$REVIEWS_ID" >/dev/null
wp menu item add-post primary "$BLOG_ID" >/dev/null
wp menu item add-post primary "$CONTACT_ID" >/dev/null

# Assign the Primary menu to Astra's `primary` header location so the header
# renders our Home-first menu order. (Without this, Astra auto-lists the pages
# alphabetically — About, Blog, Contact, Home… — which is not what we want.)
wp menu location assign primary primary || true

wp rewrite flush --hard >/dev/null

say "Done. Visit ${SITE_URL}  (admin: ${WP_ADMIN_USER:-admin} / ${WP_ADMIN_PASSWORD:-admin})"
