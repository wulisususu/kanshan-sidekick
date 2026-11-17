"""把本机素材整理进 demo（素材不进仓库，只在本机生成）。

来源（都在仓库根目录、已被 .gitignore 排除；也可用环境变量指定）：
  - 场景图：zhihu-images/（QILV_IMAGES_DIR）
      红山森林动物园/0X-*.png                         9 张动漫化成品
      秦淮河/南京夫子庙与秦淮河_动漫化/01_日系手绘插画_独立图/  6 张动漫化成品
  - 刘看山官方动作 GIF：刘看山素材/刘看山动态/（KANSHAN_ASSETS_DIR）

输出：
  web/public/bg/*.jpg          前端静景（1600~1920 宽）
  web/public/pet/*.gif         刘看山动作
  transitions/public/bg/*.png  Remotion 渲染过场用的同一批静景

宽度不足 1920 的图（秦淮河 02–06 是六宫格裁图，只有 722 宽）会先用 Real-ESRGAN 动漫模型
（pip install realesrgan-ncnn-py，需 Vulkan 显卡）放大；没装就退回 Lanczos 并提示。
拿到高清版后覆盖源图、重跑本脚本，再重渲涉及的过场即可。

用法：python tools/prepare_assets.py [--no-sr]
"""
import argparse
import os
import shutil
import sys
from pathlib import Path

from PIL import Image

DEMO = Path(__file__).resolve().parent.parent


def find_up(name: str) -> Path | None:
    for p in [DEMO, *DEMO.parents]:
        if (p / name).is_dir():
            return p / name
    return None


IMAGES = Path(os.environ["QILV_IMAGES_DIR"]) if os.environ.get("QILV_IMAGES_DIR") else find_up("zhihu-images")
PET_DIR = Path(os.environ["KANSHAN_ASSETS_DIR"]) if os.environ.get("KANSHAN_ASSETS_DIR") else (find_up("刘看山素材") or Path("_missing")) / "刘看山动态"

HS = "红山森林动物园"
QH = "秦淮河/南京夫子庙与秦淮河_动漫化/01_日系手绘插画_独立图"
SCENES = {
    # 前端文件名: (源图相对路径, 目标宽度)
    "hs-monkey": (f"{HS}/02-猴山远景.png", 1600),
    "hs-monkey-detail": (f"{HS}/03-猴群活动.png", 1600),
    "hs-panda": (f"{HS}/06-熊猫坐姿.png", 1600),
    "hs-panda-detail": (f"{HS}/07-熊猫爬树.png", 1600),
    "hs-cat": (f"{HS}/05-狞猫.png", 1600),
    "hs-cat-detail": (f"{HS}/04-花豹.png", 1600),
    "hs-elephant": (f"{HS}/08-双象依偎.png", 1600),
    "hs-hornbill": (f"{HS}/09-犀鸟栖木.png", 1600),
    "hs-hornbill-detail": (f"{HS}/01-犀鸟展翅.png", 1600),
    "qh-gate": (f"{QH}/01_夫子庙正门.png", 1920),
    "qh-arch": (f"{QH}/02_古秦淮牌坊.png", 1920),
    "qh-bank": (f"{QH}/03_秦淮河夜景_河岸.png", 1920),
    "qh-boat": (f"{QH}/04_秦淮河夜景_游船.png", 1920),
    "qh-canal": (f"{QH}/05_秦淮河夜景_河道.png", 1920),
    "qh-stage": (f"{QH}/06_秦淮河夜景_戏台.png", 1920),
}
PETS = {"idle": "待机", "greet": "打招呼", "wander": "晃悠", "computer": "电脑", "ball": "运球", "sleepy": "瞌睡"}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-sr", action="store_true", help="不用 Real-ESRGAN，直接 Lanczos 放大")
    args = ap.parse_args()
    if not IMAGES or not IMAGES.is_dir():
        sys.exit("找不到 zhihu-images/：放到仓库根目录，或设置 QILV_IMAGES_DIR")

    sr = None
    if not args.no_sr:
        try:
            from realesrgan_ncnn_py import Realesrgan

            sr = Realesrgan(gpuid=0, model=3)  # realesrgan-x4plus-anime
        except Exception as e:  # 没装或没有 Vulkan
            print(f"[warn] Real-ESRGAN 不可用（{type(e).__name__}），低清图改用 Lanczos 放大")

    web_bg = DEMO / "web" / "public" / "bg"
    tr_bg = DEMO / "transitions" / "public" / "bg"
    web_bg.mkdir(parents=True, exist_ok=True)
    tr_bg.mkdir(parents=True, exist_ok=True)
    for name, (rel, width) in SCENES.items():
        src = IMAGES / rel
        if not src.exists():
            print(f"[skip] 缺源图 {rel}")
            continue
        im = Image.open(src).convert("RGB")
        if im.width < width and sr is not None:
            im = sr.process_pil(im)
        out = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
        out.save(web_bg / f"{name}.jpg", quality=90)
        out.save(tr_bg / f"{name}.png")
        print(f"[bg] {name:20s} {rel}  ->  {out.size[0]}x{out.size[1]}")

    pet_out = DEMO / "web" / "public" / "pet"
    pet_out.mkdir(parents=True, exist_ok=True)
    for key, cn in PETS.items():
        hits = sorted(PET_DIR.glob(f"{cn}*.gif")) if PET_DIR.is_dir() else []
        if not hits:
            print(f"[skip] 缺刘看山动作 {cn}*.gif（{PET_DIR}）")
            continue
        shutil.copyfile(hits[0], pet_out / f"{key}.gif")
        print(f"[pet] {key:8s} <- {hits[0].name}")


if __name__ == "__main__":
    main()
