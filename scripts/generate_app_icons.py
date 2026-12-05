"""
Generate the customer app's launcher icon, adaptive icon layers, splash mark,
Play Store 512 icon and 1024x500 feature graphic from the Atarashi emblem.

Run from the repo root:  python scripts/generate_app_icons.py
Source: design/brand/app-icon-512.png (red emblem on transparent, the largest copy we have).
Requires Pillow.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'design/brand/app-icon-512.png'
APP = ROOT / 'apps/customer/assets/images'
PLAY = ROOT / 'google_play_assets/customer_app'

WHITE = (255, 255, 255)
CANVAS = (248, 249, 250)       # theme.colors.background #F8F9FA
INK = (15, 23, 42)             # theme.colors.primary #0F172A
SLATE = (71, 85, 105)          # theme.colors.textSecondary #475569
RED = (217, 67, 43)            # Atarashi brand red #D9432B

emblem = Image.open(SRC).convert('RGBA')
emblem = emblem.crop(emblem.getbbox())


def fit(img, box):
    """Resize img to fit inside a box x box square, keeping aspect ratio."""
    s = box / max(img.size)
    return img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)


def centered(size, mark, bg):
    canvas = Image.new('RGBA', (size, size), bg)
    canvas.alpha_composite(mark, ((size - mark.width) // 2, (size - mark.height) // 2))
    return canvas


# Legacy/iOS icon: full square, white, emblem at ~62%.
centered(1024, fit(emblem, 640), WHITE + (255,)).save(APP / 'icon.png')

# Adaptive icon: the launcher mask keeps roughly the centre 66%, so the mark sits in ~56%.
centered(1024, fit(emblem, 560), (0, 0, 0, 0)).save(APP / 'android-icon-foreground.png')
Image.new('RGBA', (1024, 1024), WHITE + (255,)).save(APP / 'android-icon-background.png')

# Monochrome (themed icons): Android tints it, so only the alpha matters.
mono_mark = fit(emblem, 560)
mono = Image.new('RGBA', mono_mark.size, WHITE + (0,))
mono.putalpha(mono_mark.getchannel('A'))
centered(1024, mono, (0, 0, 0, 0)).save(APP / 'android-icon-monochrome.png')

# Splash mark: transparent, drawn on the #F8F9FA splash background.
centered(512, fit(emblem, 480), (0, 0, 0, 0)).save(APP / 'splash-icon.png')

# Play Store icon: 512x512 full-bleed square (Play applies its own mask). Same art as launcher.
(PLAY / 'icon').mkdir(parents=True, exist_ok=True)
centered(1024, fit(emblem, 640), WHITE + (255,)).resize((512, 512), Image.LANCZOS).save(PLAY / 'icon/icon_512x512.png')
centered(1024, fit(emblem, 560), (0, 0, 0, 0)).save(PLAY / 'icon/adaptive_icon_foreground.png')

# Feature graphic 1024x500, 24-bit RGB, no alpha.
W, H = 1024, 500
fg = Image.new('RGBA', (W, H), CANVAS + (255,))
d = ImageDraw.Draw(fg)
card = (56, 70, 380, 430)
d.rounded_rectangle((card[0] + 6, card[1] + 10, card[2] + 6, card[3] + 10), 48, fill=(226, 232, 240, 255))
d.rounded_rectangle(card, 48, fill=WHITE + (255,))
mark = fit(emblem, 250)
fg.alpha_composite(mark, (card[0] + (card[2] - card[0] - mark.width) // 2, card[1] + (card[3] - card[1] - mark.height) // 2))
bold = ImageFont.truetype('segoeuib.ttf', 76)
semi = ImageFont.truetype('seguisb.ttf', 36)
reg = ImageFont.truetype('segoeui.ttf', 28)
x = 440
d.text((x, 118), 'Atarashi', font=bold, fill=INK)
d.text((x + 2, 210), 'Parcel delivery, on demand', font=semi, fill=RED)
d.text((x + 2, 282), 'Book a bike, auto, car or pickup', font=reg, fill=SLATE)
d.text((x + 2, 322), 'and see the fare before you confirm.', font=reg, fill=SLATE)
(PLAY / 'feature_graphic').mkdir(parents=True, exist_ok=True)
fg.convert('RGB').save(PLAY / 'feature_graphic/feature_graphic_1024x500.png')

print('icons, splash, Play icon and feature graphic written')
