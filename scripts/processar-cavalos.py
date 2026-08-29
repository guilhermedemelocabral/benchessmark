from PIL import Image
import os

src = r"imagens-geradas"
dst = r"public\pecas"
os.makedirs(dst, exist_ok=True)


def trim(im: Image.Image, pad: int = 10) -> Image.Image:
    a = im.split()[-1]
    bbox = a.getbbox()
    if not bbox:
        return im
    l, t, r, b = bbox
    l = max(0, l - pad)
    t = max(0, t - pad)
    r = min(im.width, r + pad)
    b = min(im.height, b + pad)
    return im.crop((l, t, r, b))


def process_black(path_in: str, path_out: str) -> None:
    im = Image.open(path_in).convert("RGBA")
    px = im.load()
    w, h = im.size
    for y in range(h):
        for x in range(w):
            r, g, b, _a = px[x, y]
            if r > 235 and g > 235 and b > 235:
                px[x, y] = (r, g, b, 0)
            elif r > 208 and g > 208 and b > 208 and abs(r - g) < 14 and abs(g - b) < 14:
                fade = int(255 * (1 - (min(r, g, b) - 208) / 47))
                px[x, y] = (r, g, b, max(0, min(255, fade)))
    out = trim(im)
    out.save(path_out, "PNG")
    print("black", out.size, path_out)


def process_white(path_in: str, path_out: str) -> None:
    im = Image.open(path_in).convert("RGBA")
    px = im.load()
    w, h = im.size
    for y in range(h):
        for x in range(w):
            r, g, b, _a = px[x, y]
            maxc = max(r, g, b)
            minc = min(r, g, b)
            warm = (r + g) / 2 - b
            # checkerboard / cool light bg
            if maxc > 175 and (maxc - minc) < 30 and warm < 20:
                px[x, y] = (r, g, b, 0)
            elif maxc > 200 and (maxc - minc) < 42 and warm < 14:
                px[x, y] = (r, g, b, 0)
            elif maxc > 220 and warm < 10:
                px[x, y] = (r, g, b, 0)
    out = trim(im)
    out.save(path_out, "PNG")
    print("white", out.size, path_out)


process_black(os.path.join(src, "1.jpg"), os.path.join(dst, "cavalo-preto.png"))
process_white(os.path.join(src, "2.jpg"), os.path.join(dst, "cavalo-branco.png"))
print("done")
