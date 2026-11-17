"""把 content.json 改成多章节结构，并加入第二章「夫子庙—秦淮河」。可重复运行（幂等）。"""
import json
from pathlib import Path

P = Path(__file__).resolve().parent.parent / "src" / "content.json"
c = json.loads(P.read_text(encoding="utf-8"))

# ── 1. 多章节结构 ──
if "chapters" not in c:
    hs = c.pop("chapter")
    c["chapters"] = [
        {
            **hs,
            "kicker": "看山奇旅 · 南京篇 · 第一章",
            "postcard": {"image": "hs-hornbill-detail.jpg", "msg": "今天我们没看表演，只看了动物自己过日子。"},
            "zhihu": c.pop("zhihu"),
            "next": "NJ-QH",
        }
    ]
c["chapters"] = [ch for ch in c["chapters"] if ch["id"] != "NJ-QH"]
c["chapters"].append(
    {
        "id": "NJ-QH",
        "city": "南京",
        "title": "夫子庙—秦淮河",
        "question": "一河灯火，半部金陵",
        "kicker": "看山奇旅 · 南京篇 · 第二章",
        "start": "qh-gate",
        "postcard": {"image": "qh-boat.jpg", "msg": "从学宫、贡院到桨声灯影，一条河装下了半部金陵。"},
        "zhihu": {
            "status": "pending",
            "note": "本章画面的参考照片来自下面第一篇知乎游记（动漫化重绘，授权待确认）。正式版会在这里调用知乎搜索，展示带作者、时间和赞同数的真实回答；本 demo 尚未接入实时检索，以下文章也还没有逐篇审校。",
            "links": [
                {"title": "夫子庙与秦淮河实地游记（本章参考照片来源）", "url": "https://zhuanlan.zhihu.com/p/56324667"},
                {"title": "江南贡院与考场分区实地游记", "url": "https://www.zhihu.com/tardis/bd/art/624627317"},
                {"title": "乌衣巷与王谢故事实地游记", "url": "https://www.zhihu.com/tardis/bd/art/624627547"},
                {"title": "李香君故居实地游记", "url": "https://zhuanlan.zhihu.com/p/624595992"},
            ],
        },
    }
)

c["kinds"]["poem"] = {"label": "古诗文", "tone": "green"}

# ── 2. 来源（逐条核对过原文，见 README）──
c["sources"].update(
    {
        "chinadaily-2023": {
            "type": "media",
            "title": "说起文庙，如果只知道北京孔庙，那就out了！",
            "publisher": "中国日报网（来源：道中华）",
            "date": "2023-08-31",
            "url": "https://cn.chinadaily.com.cn/a/202308/31/WS64f01b1ca310936092f1f9fe.html",
            "quote": "南京夫子庙，始建于东晋咸康三年(337年)。",
        },
        "thepaper-2018-qh": {
            "type": "media",
            "title": "古建奇谈：六朝金粉地，十里秦淮河",
            "publisher": "澎湃号·政务（安居北京）",
            "date": "2018-03-06",
            "url": "https://m.thepaper.cn/newsDetail_forward_2019005",
            "quote": "根据王导提议“治国以培育人材为重”，立太学于秦淮河南岸；孔庙是宋仁宗景祐元年（1034年）就东晋学宫扩建而成的；因为祭奉的是孔夫子，故又称夫子庙",
        },
        "chinawriter-2024": {
            "type": "media",
            "title": "秦淮两岸的文事（《福建文学》2024年第7期）",
            "publisher": "中国作家网",
            "date": "2024-08-01",
            "url": "https://www.chinawriter.com.cn/n1/2024/0729/c419003-40287961.html",
            "quote": "夫子庙前有一块明朝万历年间的照壁……长110米，高10米，全部由墙砖砌成；南京人宣称，他们的泮池，便是秦淮河……世界上仅此一例",
        },
        "njfzm-scenic": {
            "type": "official",
            "title": "景点风采",
            "publisher": "南京夫子庙景区官网",
            "date": "2026-11 查阅",
            "url": "https://www.njfzm.net/fzm-website/scenic/",
            "quote": "秦淮河、南京夫子庙大成殿、贡院街、古秦淮牌坊、南京中国科举博物馆·江南贡院、王导谢安纪念馆、李香君故居……",
        },
        "yzwb-2025-08": {
            "type": "media",
            "title": "文化中国行｜贡院街：千年文脉与市井烟火的交响",
            "publisher": "扬子晚报（来源：荔枝新闻）",
            "date": "2025-08-08",
            "url": "https://www.yzwb.net/news/yw/202508/t20250808_247206.html",
            "quote": "在明清江南贡院鼎盛时期拥有20644间号舍，可容纳2万余名考生同时应试。",
        },
        "ourchinastory-2026": {
            "type": "media",
            "title": "高铁沿线游｜南京开卷之旅 赴古代科举考场",
            "publisher": "中国文化研究院",
            "date": "2026-06-28",
            "url": "https://www.ourchinastory.com/cn/amp/17064",
            "quote": "直至2017年中国科举博物馆在江南贡院遗址开幕；包括地面的江南贡院遗址、明远楼遗址和地底的博物馆",
        },
        "gmw-2023": {
            "type": "media",
            "title": "秦淮河的由来，你知道吗？",
            "publisher": "光明网（来源：南京日报）",
            "date": "2023-07-03",
            "url": "https://m.gmw.cn/2023-07/03/content_1303426001.htm",
            "quote": "南京城有一条河叫淮水，也叫龙藏浦；是秦始皇下令凿断方山附近的长陇……当然，这只是一个传说；内秦淮河道流经夫子庙，全长五公里，也就是古今闻名的“十里秦淮”",
        },
        "chinawriter-2020": {
            "type": "media",
            "title": "朱自清与俞平伯的友谊",
            "publisher": "中国作家网（来源：封面新闻）",
            "date": "2020-12-23",
            "url": "https://www.chinawriter.com.cn/n1/2020/1223/c404063-31976075.html",
            "quote": "他们约好以《桨声灯影里的秦淮河》为题，各自写一篇散文",
        },
        "yzwb-2026-10": {
            "type": "media",
            "title": "国庆假期日均万人“夜泊秦淮”，八方游客“泛舟入戏”",
            "publisher": "扬子晚报（紫金山新闻）",
            "date": "2026-10-05",
            "url": "https://www.yzwb.net/news/jiangsu/nanjing/202610/t20261005_399775.html",
            "quote": "夫子庙泮池码头的内秦淮河游船售票处；“天下文枢”的牌坊、“二龙戏珠”的大照壁、古朴典雅的文德桥；《桨声灯影》光影秀致敬朱自清、俞平伯经典散文",
        },
        "ihchina-qhdh": {
            "type": "official",
            "title": "秦淮灯会",
            "publisher": "中国非物质文化遗产网",
            "date": "公布时间 2006（第一批）",
            "url": "https://www.ihchina.cn/project_details/15014/",
            "quote": "秦淮灯会 · 公布时间：2006(第一批)",
        },
    }
)

# ── 3. 第二章场景 ──
L = lambda i, kind, text, **kw: {"id": i, "kind": kind, "text": text, **kw}
c["scenes"].update(
    {
        "qh-gate": {
            "chapter": "NJ-QH",
            "name": "夫子庙",
            "image": "qh-gate.jpg",
            "objectPosition": "50% 38%",
            "pet": "right",
            "lines": [
                L("qh-gate-1", "story", "第二章，我们到秦淮河边的夫子庙啦。门楼上写着“南京夫子庙”。", pose="greet"),
                L("qh-gate-2", "media", "公元 337 年，东晋的王导提议“治国以培育人材为重”，在秦淮河南岸立了太学。", sources=["chinadaily-2023", "thepaper-2018-qh"], say="公元三百三十七年，东晋的王导提议，治国以培育人材为重，在秦淮河南岸立了太学。"),
                L("qh-gate-3", "media", "到了宋代景祐元年，也就是 1034 年，人们在学宫前扩建孔庙、祭奉孔夫子，所以它又叫“夫子庙”。", sources=["thepaper-2018-qh"], say="到了宋代景祐元年，也就是一零三四年，人们在学宫前扩建孔庙、祭奉孔夫子，所以它又叫夫子庙。"),
                L("qh-gate-4", "media", "南京人还爱说：夫子庙的泮池，就是秦淮河本身。把天然活水引进学宫，“世界上仅此一例”。", sources=["chinawriter-2024"]),
                L("qh-gate-5", "story", "趁天还亮，先去逛逛古街？还是直接去河边，等天黑看灯？", pose="wander"),
            ],
            "followups": [
                {"q": "门口那面大照壁有多长？", "a": L("qh-gate-q1", "media", "有文章写，夫子庙前那面明朝万历年间的照壁，长 110 米、高 10 米，全部用墙砖砌成。", sources=["chinawriter-2024"], say="有文章写，夫子庙前那面明朝万历年间的照壁，长一百一十米、高十米，全部用墙砖砌成。")},
            ],
            "choices": [
                {"label": "逛逛古街", "to": "qh-arch", "transition": "T-QH-gate-arch"},
                {"label": "等天黑去河边", "to": "qh-bank", "transition": "T-QH-gate-bank"},
            ],
        },
        "qh-arch": {
            "chapter": "NJ-QH",
            "name": "古秦淮牌坊",
            "image": "qh-arch.jpg",
            "objectPosition": "50% 40%",
            "pet": "left",
            "lines": [
                L("qh-arch-1", "story", "这座牌坊上写着“古秦淮”，两边的老街挂满了红灯笼。", pose="greet"),
                L("qh-arch-2", "official", "夫子庙景区官网的景点名单里，就有古秦淮牌坊，还有贡院街和江南贡院。", sources=["njfzm-scenic"]),
                L("qh-arch-3", "media", "说到江南贡院：明清鼎盛的时候，它有 20644 间号舍，能让两万多名考生同时考试。", sources=["yzwb-2025-08"], say="说到江南贡院：明清鼎盛的时候，它有两万零六百四十四间号舍，能让两万多名考生同时考试。"),
                L("qh-arch-4", "media", "2017 年，中国科举博物馆在贡院遗址开幕。地面上是明远楼遗址，博物馆藏在地底下。", sources=["ourchinastory-2026"], say="二零一七年，中国科举博物馆在贡院遗址开幕。地面上是明远楼遗址，博物馆藏在地底下。"),
                L("qh-arch-5", "story", "天快黑了，我们去河边看灯吧。", pose="wander"),
            ],
            "followups": [
                {"q": "一间号舍有多大？", "a": L("qh-arch-q1", "unknown", "我手里的资料只说了数量，没写一间有多大。等我查到可靠的尺寸再告诉你。")},
            ],
            "choices": [{"label": "去秦淮河边", "to": "qh-bank", "transition": "T-QH-arch-bank"}],
        },
        "qh-bank": {
            "chapter": "NJ-QH",
            "name": "秦淮河畔",
            "image": "qh-bank.jpg",
            "objectPosition": "50% 50%",
            "pet": "left",
            "lines": [
                L("qh-bank-1", "story", "天黑啦！这就是秦淮河。", pose="greet"),
                L("qh-bank-2", "media", "内秦淮河流经夫子庙，全长五公里，就是古今闻名的“十里秦淮”。", sources=["gmw-2023"]),
                L("qh-bank-3", "media", "它古时候叫淮水，也叫龙藏浦。“秦淮”这个名字，是唐朝以后才流传开来的。", sources=["gmw-2023"]),
                L("qh-bank-4", "media", "还有个传说：秦始皇下令凿断方山附近的长陇，让河水穿城而过。不过，这只是一个传说。", sources=["gmw-2023"]),
                L("qh-bank-5", "story", "坐画舫游河，还是沿着河岸走走？", pose="wander"),
            ],
            "followups": [
                {"q": "秦淮灯会是什么？", "a": L("qh-bank-q1", "official", "秦淮灯会是第一批国家级非物质文化遗产，2006 年公布。具体哪天亮灯，每年以官方公告为准。", sources=["ihchina-qhdh"], say="秦淮灯会是第一批国家级非物质文化遗产，二零零六年公布。具体哪天亮灯，每年以官方公告为准。")},
            ],
            "choices": [
                {"label": "坐画舫", "to": "qh-boat", "transition": "T-QH-bank-boat"},
                {"label": "沿河走走", "to": "qh-canal", "transition": "T-QH-bank-canal"},
            ],
        },
        "qh-boat": {
            "chapter": "NJ-QH",
            "name": "夜游画舫",
            "image": "qh-boat.jpg",
            "objectPosition": "50% 55%",
            "pet": "right",
            "lines": [
                L("qh-boat-1", "story", "上船啦！画舫顶上亮着一整圈灯。", pose="greet"),
                L("qh-boat-2", "media", "夜游的船从夫子庙泮池码头出发，一路能看到“天下文枢”牌坊、“二龙戏珠”大照壁，还有文德桥。", sources=["yzwb-2026-10"]),
                L("qh-boat-3", "media", "1923 年，朱自清和俞平伯一起夜游秦淮河，约好用同一个题目各写一篇散文，就是《桨声灯影里的秦淮河》。", sources=["chinawriter-2020"], say="一九二三年，朱自清和俞平伯一起夜游秦淮河，约好用同一个题目各写一篇散文，就是桨声灯影里的秦淮河。"),
                L("qh-boat-4", "media", "现在河上还有一场《桨声灯影》光影秀，就是向他俩的文章致敬。", sources=["yzwb-2026-10"]),
                L("qh-boat-5", "story", "下一站，去看河上的戏台。", pose="wander"),
            ],
            "followups": [
                {"q": "两篇文章是什么时候写成的？", "a": L("qh-boat-q1", "media", "俞平伯那篇写于 1923 年 8 月 22 日，朱自清那篇写于同年 10 月 11 日。", sources=["chinawriter-2020"], say="俞平伯那篇写于一九二三年八月二十二日，朱自清那篇写于同年十月十一日。")},
            ],
            "choices": [{"label": "去看戏台", "to": "qh-stage", "transition": "T-QH-boat-stage"}],
        },
        "qh-canal": {
            "chapter": "NJ-QH",
            "name": "河道夜色",
            "image": "qh-canal.jpg",
            "objectPosition": "50% 55%",
            "pet": "left",
            "lines": [
                L("qh-canal-1", "story", "沿着河岸走，两边是亮灯的老房子和石栏杆。", pose="greet"),
                L("qh-canal-2", "poem", "唐代杜牧写过：“烟笼寒水月笼沙，夜泊秦淮近酒家。”", sources=["thepaper-2018-qh"]),
                L("qh-canal-3", "poem", "刘禹锡写附近的乌衣巷：“旧时王谢堂前燕，飞入寻常百姓家。”", sources=["thepaper-2018-qh"]),
                L("qh-canal-4", "story", "诗里写的是城市的兴衰。前面，就是河上的戏台了。", pose="wander"),
            ],
            "followups": [
                {"q": "“王谢”是谁？", "a": L("qh-canal-q1", "common", "指东晋的王导、谢安两大家族。夫子庙景区里就有一座王导谢安纪念馆。", sources=["njfzm-scenic"])},
            ],
            "choices": [{"label": "去看戏台", "to": "qh-stage", "transition": "T-QH-canal-stage"}],
        },
        "qh-stage": {
            "chapter": "NJ-QH",
            "name": "水岸戏台",
            "image": "qh-stage.jpg",
            "objectPosition": "50% 55%",
            "pet": "right",
            "lines": [
                L("qh-stage-1", "story", "最后一站，河对岸亮灯的戏台，倒影铺满了水面。", pose="greet"),
                L("qh-stage-2", "unknown", "这张画是照着一篇知乎游记里的照片画的。这座戏台叫什么，我还没核实；画上的匾额是作画时加的，原照片里没有。"),
                L("qh-stage-3", "official", "秦淮的夜，最热闹的还是灯会。秦淮灯会是第一批国家级非物质文化遗产。", sources=["ihchina-qhdh"]),
                L("qh-stage-4", "story", "从学宫、贡院，到桨声灯影，一条河装下了半部金陵。下回，我们换条路再来。", pose="wander"),
            ],
            "followups": [
                {"q": "李香君故居也在这附近吗？", "a": L("qh-stage-q1", "official", "在的，夫子庙景区官网的景点名单里就有李香君故居。具体怎么走，以景区导览为准。", sources=["njfzm-scenic"])},
            ],
            "choices": [],
        },
    }
)
for sid, s in c["scenes"].items():
    s.setdefault("chapter", "NJ-HS")

P.write_text(json.dumps(c, ensure_ascii=False, indent=2), encoding="utf-8")
print("chapters:", [ch["id"] for ch in c["chapters"]], "scenes:", len(c["scenes"]), "sources:", len(c["sources"]))
