"""
Frame raw emulator captures into Google Play phone screenshots.

Play requires each side between 320 and 3840 px and the long side no more than
twice the short side, so raw 1080x2424 captures (ratio 2.24) are rejected.
This puts each capture in a phone frame on a 1080x1920 (9:16) canvas with a
headline, and saves 24-bit RGB PNGs (no alpha).

Usage (repo root):
  python scripts/frame_store_screenshots.py <raw_dir> <out_dir>
<raw_dir> holds NN_name.png files; captions come from CAPTIONS below.
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 1080, 1920
CANVAS = (248, 249, 250)   # #F8F9FA
INK = (15, 23, 42)         # #0F172A
SLATE = (71, 85, 105)      # #475569
RED = (217, 67, 43)        # #D9432B

CAPTIONS = {
    'sign_in': ('Sign in with your', 'mobile number', 'One-time password by SMS, or email and password.'),
    'onboarding': ('Set up your', 'profile in a minute', 'Name, address, and GSTIN if you book for a business.'),
    'home': ('Send a parcel', 'across your city', 'Enter pickup and drop-off, then pick a vehicle.'),
    'vehicles': ('Bike, auto,', 'car or pickup', 'Choose the vehicle that fits your parcel.'),
    'fare': ('See the fare', 'before you book', 'A clear quote for every trip, in rupees.'),
    'address': ('Find any address', 'in seconds', 'Search with map suggestions for pickup and drop-off.'),
    'wallet': ('Your wallet,', 'at a glance', 'Check your Atarashi balance any time.'),
}


def caption_for(stem: str):
    for key, text in CAPTIONS.items():
        if key in stem:
            return text
    raise SystemExit(f'no caption for {stem}; add one to CAPTIONS')


def frame(raw: Image.Image, title1: str, title2: str, sub: str) -> Image.Image:
    canvas = Image.new('RGB', (W, H), CANVAS)
    d = ImageDraw.Draw(canvas)
    f_title = ImageFont.truetype('segoeuib.ttf', 74)
    f_sub = ImageFont.truetype('segoeui.ttf', 36)
    d.text((W // 2, 120), title1, font=f_title, fill=INK, anchor='mm')
    d.text((W // 2, 205), title2, font=f_title, fill=RED, anchor='mm')
    d.text((W // 2, 290), sub, font=f_sub, fill=SLATE, anchor='mm')

    # Phone: screenshot scaled to fit, rounded, with a dark bezel and soft shadow.
    top = 360
    screen_h = H - top - 40
    screen_w = round(raw.width * screen_h / raw.height)
    shot = raw.convert('RGB').resize((screen_w, screen_h), Image.LANCZOS)
    bezel = 18
    x0 = (W - screen_w) // 2
    box = (x0 - bezel, top - bezel, x0 + screen_w + bezel, top + screen_h + bezel)

    shadow = Image.new('L', (W, H), 0)
    ImageDraw.Draw(shadow).rounded_rectangle((box[0] + 8, box[1] + 22, box[2] + 8, box[3] + 22), 70, fill=90)
    shadow = shadow.filter(ImageFilter.GaussianBlur(28))
    canvas.paste(Image.new('RGB', (W, H), (148, 163, 184)), (0, 0), shadow)

    d = ImageDraw.Draw(canvas)
    d.rounded_rectangle(box, 70, fill=(17, 24, 39))
    mask = Image.new('L', shot.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, *shot.size), 54, fill=255)
    canvas.paste(shot, (x0, top), mask)
    return canvas


def main():
    raw_dir, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    files = sorted(raw_dir.glob('[0-9][0-9]_*.png'))
    if not files:
        raise SystemExit(f'no NN_*.png captures in {raw_dir}')
    for f in files:
        img = frame(Image.open(f), *caption_for(f.stem))
        assert img.mode == 'RGB' and img.size == (W, H)
        img.save(out_dir / f.name)
        print('framed', f.name)


if __name__ == '__main__':
    main()
