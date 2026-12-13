"""Bảng thuật ngữ 用語集 bản cùng tông sách (Zalo nhóm 13/12: "edit giúp chị … nó màu như giống cái màu sản phẩm màu vàng vàng …
thêm bên cạnh … cây tre"; anh Hải hỏi "tức là em sửa PDF sao cho đồng bộ màu đúng ko ạ" → nhóm: "chính xác rồi").
Chữ lấy nguyên văn từ 用語集.pdf của nhóm (pdftotext -bbox → yougo.json; chỉ tách lại "SEA Games" bị dính chữ).
  /usr/local/bin/python3 scripts/book/covers/make_yougo.py   → scripts/book/covers/yougo.html (tự chia trang A4 bằng JS)
  Chrome --headless=new --no-pdf-header-footer --virtual-time-budget=20000 --print-to-pdf=out.pdf file://…/yougo.html
  make_yougo.py cot   → yougo-cot.html: bản có đường kẻ chia cột (anh Hải 13/12: "t vẫn muốn chia cột")"""
import json, pathlib, html, sys
COT = 'cot' in sys.argv[1:]
HERE = pathlib.Path(__file__).resolve().parent
d = json.load(open(HERE / 'yougo.json'))
ACC = ['#5f7350', '#94532f', '#346464']   # màu chương 1, 2, 3 của sách (build.mjs ACC)
TINT = ['#e3e8d8', '#f1dccd', '#d9e6e3']  # build.mjs TINT
starts = [1, 26, 56]
e = html.escape
blocks = []
for pi, title in enumerate(d['parts']):
    num, name = title.split('.', 1)
    num = num.replace('パート', '').strip()
    lo, hi = starts[pi], (starts[pi + 1] if pi + 1 < len(starts) else 999)
    blocks.append({'t': 'part', 'p': pi, 'num': num, 'name': name.strip()})
    for r in d['rows']:
        if lo <= r['n'] < hi:
            blocks.append({'t': 'row', 'p': pi, **{k: r[k] for k in ('n', 'go', 'yomi', 'imi')}})
A = '../../../public/assets/book'
# Zalo 13/12: nhóm duyệt bìa 用語集 → bìa làm trang 1 của PDF (5 trang: bìa + 4 trang bảng)
import re
cv = (HERE / 'yougo-cover.html').read_text()
cv_css = re.search(r'<style>(.*?)</style>', cv, re.S).group(1)
cv_div = re.search(r'(<div id="c">.*?</div>)\s*</body>', cv, re.S).group(1)
rules = []
for sel, body in re.findall(r'([^{}]+)\{([^{}]*)\}', cv_css):
    sel = sel.strip()
    if sel.startswith('html'):
        continue
    rules.append(','.join(x.strip() if x.strip().startswith('#c') else '#c ' + x.strip() for x in sel.split(',')) + ' {' + body + '}')
cover_css = '\n  '.join(rules) + '\n  #c { margin: 0; zoom: calc(793.7 / 600); }'
COT_CSS = '''/* đường kẻ chia cột: ô giãn hết chiều cao hàng để vạch chạy liền từ trên xuống */
  .row { align-items: stretch; }
  .row > div { display: flex; align-items: center; }
  .row > div + div { border-left: .5pt solid #d9c9a8; }
  .th > div { justify-content: center; }
  .th > div + div { border-left-color: rgb(251 244 230 / .45); }
  .n { justify-content: center; }
  /* anh Hải 13/12: "bản D ko có viền bo ngoài của table à" → khung ngoài cho từng khúc bảng (mỗi part, mỗi trang) */
  .row { border-left: .7pt solid #c9ad74; border-right: .7pt solid #c9ad74; }
  .row:last-child, .row:has(+ .part) { border-bottom: .7pt solid #c9ad74; border-radius: 0 0 1mm 1mm; }
  .th { border-left-color: var(--acc); border-right-color: var(--acc); }''' if COT else ''
page = f'''<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>用語集</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@500;600&family=Noto+Serif+JP:wght@400;500&family=Lora:wght@400;500&family=Playfair+Display:wght@400;500&display=swap">
<style>
  @page {{ size: A4; margin: 0; }}
  html {{ -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
  body {{ margin: 0; font-family: 'Noto Serif JP', serif; color: #2b2118; background: #666; }}
  .page {{ position: relative; width: 210mm; height: 297mm; overflow: hidden; break-after: page; background: #f7f0e1 url({A}/paper/giay.webp) center / cover; }}
  @media screen {{ .page {{ margin: 8mm auto; box-shadow: 0 2px 12px #0006; }} }}
  .frame {{ position: absolute; inset: 9mm; border: .8pt solid #c4a467; }}
  .frame::after {{ content: ''; position: absolute; inset: 1.6mm; border: .4pt solid #d9c9a8; }}
  .tre {{ position: absolute; top: 0; width: 44mm; opacity: .85; }}
  .tre.l {{ left: 0; transform: scaleX(-1); }}
  .tre.r {{ right: 0; }}
  .content {{ position: absolute; top: 25mm; left: 20mm; right: 20mm; bottom: 22mm; }}
  .folio {{ position: absolute; bottom: 12.5mm; width: 100%; text-align: center; font: 9pt 'Lora', serif; color: #6b5844; letter-spacing: .1em; }}
  header {{ text-align: center; margin: 0 0 7mm; }}
  h1 {{ font: 600 30pt/1.15 'Shippori Mincho', serif; letter-spacing: .18em; text-indent: .18em; color: #553d27; margin: 0; }}
  .rule {{ width: 14mm; height: 1pt; background: #b08a4a; margin: 4mm auto 0; }}
  .part {{ display: flex; margin: 0 0 2.5mm; background: var(--tint); border-radius: 1.2mm; overflow: hidden; }}
  .part:not(:first-child) {{ margin-top: 7mm; }}
  .part .num {{ background: var(--acc); color: #fbf4e6; font: 600 11pt 'Shippori Mincho', serif; padding: 2.4mm 4mm; letter-spacing: .08em; white-space: nowrap; }}
  .part .name {{ font: 600 12pt 'Shippori Mincho', serif; color: #4a3523; padding: 2.4mm 4mm; letter-spacing: .04em; }}
  .row {{ display: grid; grid-template-columns: 14mm 32% 31% 1fr; align-items: center; border-bottom: .5pt solid #d9c9a8; font-size: 11pt; line-height: 1.5; }}
  .row > div {{ padding: 2.5mm 2.6mm; }}
  .row.odd {{ background: rgb(239 227 198 / .5); }}
  .th {{ background: var(--acc); color: #fbf4e6; border: 0; font: 600 10pt 'Shippori Mincho', serif; letter-spacing: .12em; border-radius: 1mm 1mm 0 0; }}
  .th > div {{ padding: 2mm 2.6mm; }}
  .n {{ text-align: center; color: #7a5a28; font-family: 'Lora', serif; }}
  .th .n {{ color: #fbf4e6; font-family: 'Shippori Mincho', serif; letter-spacing: 0; white-space: nowrap; padding-left: 0; padding-right: 0; }}
  .go {{ font-weight: 500; color: #3b2a1c; }}
  .yomi {{ color: #5d4c3c; }}
  .imi {{ font-family: 'Lora', 'Noto Serif JP', serif; color: #3b2a1c; }}
  /* Zalo nhóm 13/12 21:27 (ảnh hàng 順番 語彙 読み方 意味): "căn giữa các chữ này" · "cả 3 part nhả" */
  .th > div {{ text-align: center; }}
  {COT_CSS}
  {cover_css}
</style></head><body>
<div class="page">{cv_div}</div>
<script>
const BLOCKS = {json.dumps(blocks, ensure_ascii=False)};
const ACC = {json.dumps(ACC)}, TINT = {json.dumps(TINT)};
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({{'&': '&amp;', '<': '&lt;', '>': '&gt;'}})[c]);
let pages = 0, content = null, odd = 0; // số trang của phần bảng (bìa không đánh số)
function newPage() {{
  pages++;
  const p = document.createElement('div');
  p.className = 'page';
  p.innerHTML = `<div class="frame"></div><img class="tre l" src="{A}/paper/tre.svg" alt=""><img class="tre r" src="{A}/paper/tre.svg" alt=""><div class="content"></div><div class="folio">${{pages}}</div>`;
  document.body.appendChild(p);
  content = p.querySelector('.content');
}}
const vars = (p) => `--acc:${{ACC[p]}};--tint:${{TINT[p]}}`;
const th = (p) => `<div class="row th" style="${{vars(p)}}"><div class="n">順番</div><div>語彙</div><div>読み方</div><div>意味</div></div>`;
const html = (b) => b.t === 'part'
  ? `<div class="part" style="${{vars(b.p)}}"><span class="num">パート${{esc(b.num)}}</span><span class="name">${{esc(b.name)}}</span></div>` + th(b.p)
  : `<div class="row${{odd++ % 2 ? ' odd' : ''}}"><div class="n">${{b.n}}</div><div class="go">${{esc(b.go)}}</div><div class="yomi">${{esc(b.yomi)}}</div><div class="imi">${{esc(b.imi)}}</div></div>`;
const over = () => content.scrollHeight > content.clientHeight + 0.5;
function add(markup) {{ const t = document.createElement('div'); t.innerHTML = markup; const nodes = [...t.childNodes]; nodes.forEach((n) => content.appendChild(n)); return nodes; }}
document.fonts.ready.then(() => {{
  newPage();
  add('<header><h1>用語集</h1><div class="rule"></div></header>');
  BLOCKS.forEach((b, i) => {{
    if (b.t === 'part') odd = 0;
    const save = odd;
    // tiêu đề パート không đứng lẻ cuối trang: đặt cùng dòng đầu của nó
    let nodes = add(html(b));
    if (b.t === 'part' && BLOCKS[i + 1]) nodes = nodes.concat(add(html(BLOCKS[i + 1])));
    if (over()) {{
      nodes.forEach((n) => n.remove());
      odd = save;
      newPage();
      if (b.t === 'row') add(th(b.p));
      nodes = add(html(b));
      if (b.t === 'part' && BLOCKS[i + 1]) add(html(BLOCKS[i + 1]));
    }}
    if (b.t === 'part') BLOCKS[i + 1].done = true;
  }});
  document.body.dataset.pages = pages;
}});
// dòng đầu của mỗi パート đã đặt cùng tiêu đề: bỏ qua ở lượt sau
BLOCKS.forEach = function (fn) {{ for (let i = 0; i < this.length; i++) if (!this[i].done) fn(this[i], i) }};
</script>
</body></html>'''
(HERE / ('yougo-cot.html' if COT else 'yougo.html')).write_text(page)
print('blocks', len(blocks))
