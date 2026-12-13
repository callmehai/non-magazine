import { createContext, Fragment, lazy, memo, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MagazineContext } from '../lib/context.js'
import { asset } from '../lib/assets.js'
import { PAGE_W, PAGE_H } from './model.js'
import { useCanvasLang, textOf, fontOf, sizeOf, hasLang, parseRuby, plainText } from './lang.js'
import { useThumbSrc } from './thumbs.js'
import { ensureFont } from './fonts.js'
import { t } from '../lib/i18n.js'
import { PAPER_BASE, paperOf } from './papers.js'
import { useTab } from './tabs.js'

// bản đồ, mô hình 3D… chỉ tải khi trang có phần tử tương tác
const Widget = lazy(() => import('./widgets/index.jsx'))

// ảnh bấm để xem lớn (chế độ đọc; trừ ảnh tràn ngang trang như bìa, ảnh mở chương): cả trang dùng chung một danh sách để ← → chuyển ảnh trong lightbox
const ZoomList = createContext(null)

// Tải ảnh/video/widget của trang: 'eager' (mặc định, editor) · 'lazy' (ảnh thu nhỏ: chỉ tải khi cuộn tới)
// · 'off' (trang còn xa trong sách: chưa tải gì, kẻo mở web là tải cả trăm ảnh một lúc)
// · 'warm' (tải nền: chỉ tải ảnh, chưa dựng widget / video — tới gần mới thành 'eager')
// 'eager' | 'lazy' | 'warm' | 'off' | 'thumb' (ô thu nhỏ: ảnh thu nhỏ còn ~240px, xem canvas/thumbs.js)
export const LoadMode = createContext('eager')
const zoomable = (el) =>
  el.type === 'image' &&
  !!el.src &&
  !['Họa tiết', 'Hình vẽ', 'Ảnh bìa', 'Ảnh mở chương', 'Ảnh toàn trang', 'Bóng nắng', 'Nền ô'].includes(el.name) &&
  !/logo/i.test(`${el.name} ${el.hint}`) &&
  // anh Hải 16/11 ("sao lại cho ấn vào đây zoom ra… chỉ zoom cái nào là ảnh thôi"): hình vẽ nét của sách (deco/, fx/) không
  // phóng to, dù tên thành phần là gì (vd. "Hình nón nhóm" ở thẻ hai nhóm nón)
  !/(^|\/)assets\/book\/(deco|fx)\//.test(el.src) &&
  el.w < PAGE_W * 0.95 &&
  el.w * el.h < PAGE_W * PAGE_H * 0.8
const captionOf = (el, lang) => {
  // cap/capJa: chú thích đã định dạng như trên trang (build.mjs); sách cũ chưa có thì dùng gợi ý ảnh
  const c = plainText(lang === 'ja' ? el.capJa || el.hintJa || el.cap || el.hint : el.cap || el.hint)
  return /^GIF\b/.test(c) ? '' : c
}

/**
 * Vẽ một trang "canvas" (dữ liệu JSON do editor tạo) — dùng chung cho editor và flipbook.
 *
 * Toạ độ, cỡ chữ… tính bằng point của trang A4 (PAGE_W × PAGE_H).
 * Khung ngoài đặt font-size = 1pt theo tỉ lệ màn hình (biến CSS --pw = bề rộng trang tính bằng px),
 * nên mọi thứ bên trong dùng đơn vị em là tự co giãn.
 *
 * mode: "read" (flipbook — link, video chạy được) | "edit" (editor — chỉ hiển thị)
 * renderEl(el, node): editor bọc thêm vùng chọn quanh từng phần tử
 * side: "left" | "right" — mẫu nền (page.paper) đặt họa tiết ở mép ngoài trang
 * el.anim = { kind: "fade" | "grow", delay, dur } (giây): mỗi lần trang được lật tới, phần tử chạy hiệu ứng
 * xuất hiện (chỉ ở chế độ đọc; editor và ảnh thu nhỏ luôn hiện đủ)
 * el.pop = { z, kind: "obj" | "flat" | "bg", float }: lớp nổi — vật nổi khỏi mặt giấy, trôi theo con trỏ theo độ sâu z
 * (âm = lùi sau giấy), "obj" có bóng đổ theo hình (ảnh PNG/WebP trong suốt), float = biên độ lơ lửng (em)
 */
function CanvasPage({ page, mode = 'read', renderEl, visible, side = 'right' }) {
  const paper = paperOf(page.paper)
  const animated = mode === 'read' && (page.elements || []).some((el) => el.anim)
  // run tăng mỗi lần trang hiện ra → phần tử có hiệu ứng được dựng lại để chạy lại từ đầu; trang rời khỏi tầm mắt thì
  // về 0 (is-wait, ẩn) — soát độc lập 05/11: quay lại trang đã xem thì lúc đang lật hình vẽ hiện sẵn (còn is-play của lần
  // trước), lật xong mới tắt đi dựng lại
  const [run, setRun] = useState(0)
  useEffect(() => {
    if (animated) setRun((r) => (visible ? r + 1 : 0))
  }, [animated, visible])
  const animCls = animated ? (run ? ' is-play' : ' is-wait') : ''
  const lang = useCanvasLang()
  // ảnh của thẻ đang ẩn (el.tab, vd. lớp 2, 3 ở mục 2.1.2) không vào danh sách ← → của lightbox
  const tabSet = (page.elements || []).find((el) => el.tab)?.tab.set
  const tab = useTab(tabSet)
  const zoom = useMemo(
    () =>
      mode === 'read'
        ? (page.elements || [])
            // el.only: ảnh riêng một thứ tiếng (vd. ảnh minh họa trang hướng dẫn) — không đếm bản của thứ tiếng kia
            // (anh Hải 09/11: lightbox tr. 7 hiện "3 / 12" vì gộp cả ảnh VI lẫn JA)
            .filter((el) => zoomable(el) && (!el.tab || el.tab.i === tab) && (!el.only || el.only === (lang === 'ja' ? 'ja' : 'vi')))
            .map((el) => ({ id: el.id, src: el.src, alt: el.alt, caption: captionOf(el, lang) }))
        : null,
    [page.elements, mode, lang, tab]
  )
  return (
    <ZoomList.Provider value={zoom}>
      <div className={`cv-page is-${side}${animCls}`} style={{ background: page.bg || '#ffffff' }}>
        {paper && (
          <div className="cv-paper" aria-hidden="true">
            <Img className="cv-paper__base" src={asset(PAPER_BASE)} />
            {paper.layers.map((l) => (
              <Img key={l.at} className={`cv-paper__deco is-${l.at}`} src={asset(l.src)} />
            ))}
          </div>
        )}
        {page.bgImage && <Img className="cv-page__bg" src={asset(page.bgImage)} />}
        {(page.elements || []).map((el) => {
          const node = <Element key={animated && el.anim ? `${el.id}:${run}` : el.id} el={el} mode={mode} visible={visible} />
          return renderEl ? renderEl(el, node) : node
        })}
      </div>
    </ZoomList.Provider>
  )
}

export default memo(CanvasPage)

export function boxStyle(el) {
  return {
    left: `${el.x}em`,
    top: `${el.y}em`,
    width: `${el.w}em`,
    height: `${el.h}em`,
    transform: el.rot ? `rotate(${el.rot}deg)` : undefined,
    // hiệu ứng Dựng đứng (transform trong keyframes) giữ góc xoay của phần tử
    '--rot': el.rot ? `${el.rot}deg` : undefined,
    opacity: el.opacity ?? undefined,
  }
}

export function Element({ el, mode, visible }) {
  // el.only = 'vi' | 'ja': phần tử chỉ hiện ở một ngôn ngữ (vd. dòng địa danh đặt ngay dưới tên nón theo chiều cao chữ của từng thứ tiếng)
  const lang = useCanvasLang()
  // el.tab = { set, i }: phần tử thuộc thẻ i của nhóm set (src/canvas/tabs.js), chỉ hiện khi thẻ đó đang chọn
  const tab = useTab(el.tab?.set)
  if (el.only && el.only !== (lang === 'ja' ? 'ja' : 'vi')) return null
  const anim =
    el.anim && mode === 'read'
      ? {
          '--anim-delay': `${el.anim.delay ?? 0}s`,
          '--anim-dur': `${el.anim.dur ?? 0.6}s`,
        }
      : null
  return (
    <div
      className={`cv-el cv-el--${el.type}${el.frame ? ' has-frame' : ''}`}
      data-id={el.id}
      data-name={el.name || undefined}
      data-anim={anim ? el.anim.kind : undefined}
      data-pop={el.pop ? el.pop.kind || 'obj' : undefined}
      data-float={el.pop?.float ? '' : undefined}
      data-mirror={el.mirror ? '' : undefined}
      data-tab={el.tab ? el.tab.i : undefined}
      data-tab-off={el.tab && el.tab.i !== tab ? '' : undefined}
      style={{ ...boxStyle(el), ...anim, ...(el.pop ? { '--pz': el.pop.z ?? 1, '--pf': `${el.pop.float ?? 0}em` } : null), ...(el.frame ? { '--mat': `${el.frame}em` } : null), ...(el.round ? { borderRadius: '50%', overflow: 'hidden' } : null) }}
    >
      <ElementBody el={el} mode={mode} visible={visible} />
    </div>
  )
}

function ElementBody({ el, mode, visible }) {
  const lm = useContext(LoadMode)
  const loadOn = lm !== 'off' && lm !== 'warm'
  switch (el.type) {
    case 'text':
      return <TextBody el={el} mode={mode} />
    case 'shape':
      return (
        <PageLink el={el} mode={mode} className="cv-link--row">
          <ShapeBody el={el} />
        </PageLink>
      )
    case 'line':
      return <LineBody el={el} />
    case 'image':
      return el.src ? <ImageBody el={el} /> : <PhotoPlaceholder el={el} />
    case 'video':
      return <VideoBody el={el} mode={mode} visible={visible} />
    case 'more':
      return <MoreBody el={el} mode={mode} />
    case 'widget':
      return !loadOn ? null : (
        <Suspense fallback={null}>
          <Widget el={el} mode={mode} visible={visible} />
        </Suspense>
      )
    case 'group':
      return (
        <div
          className="cv-group"
          style={{
            width: `${el.bw}em`,
            height: `${el.bh}em`,
            transform: `scale(${el.w / el.bw}, ${el.h / el.bh})`,
          }}
        >
          {el.children.map((c, i) => (
            <Element key={c.id || i} el={c} mode={mode} visible={visible} />
          ))}
        </div>
      )
    default:
      return null
  }
}

export function textStyle(el, lang = 'vi') {
  const size = sizeOf(el, lang)
  return {
    fontFamily: fontStack(fontOf(el, lang)),
    fontWeight: el.weight || 400,
    // chữ Nhật không có kiểu nghiêng thật: trình duyệt nghiêng giả trông méo → tiếng Nhật đứng, trừ khối ghi jaItalic
    // (chú thích ảnh: nhóm chọn Mincho nghiêng, Zalo 28/11)
    fontStyle: (lang === 'ja' ? el.jaItalic : el.italic) ? 'italic' : 'normal',
    fontSize: `${size}em`,
    color: el.color,
    textAlign: el.align || 'left',
    lineHeight: el.lineHeight || 1.5,
    letterSpacing: el.tracking ? `${el.tracking / size}em` : undefined,
    writingMode: el.vertical ? 'vertical-rl' : undefined,
    '--para-gap': `${(el.paraGap || 0) / size}em`,
  }
}

function TextBody({ el, mode }) {
  const lang = useCanvasLang()
  const paras = String(textOf(el, lang)).split('\n')
  // editor đang xem tiếng Nhật mà khối này chưa dịch → hiện mờ bản tiếng Việt để biết còn thiếu
  const missing = mode === 'edit' && !hasLang(el, lang)
  const shown = missing ? 'vi' : lang
  const ref = useRef(null)
  const fix = useOrphanFix(ref, el, shown)
  // cả editor lẫn trang đọc: sửa ở đâu thấy y như người đọc thấy; đo lại khi việc chống chữ rơi lẻ đổi khoảng chữ / giữ đuôi
  useFillLeading(ref, el, shown, !!el.fillLeading, JSON.stringify(fix))
  const body = (
    <div ref={ref} className={`cv-text ${el.vertical ? 'is-vertical' : ''} ${missing ? 'is-missing' : ''} ${el.linkStyle === 'cta' ? 'is-cta' : ''}`} style={textStyle(el, shown)} lang={shown}>
      {paras.map((p, i) => (
        <p key={i} style={fix[i] === 'wb' ? { wordBreak: 'normal' } : fix[i]?.startsWith('-') ? { letterSpacing: fix[i] } : undefined}>
          {p ? <ParaText text={p} el={el} lang={shown} keep={fix[i] === 'keep'} /> : '\u00a0'}
        </p>
      ))}
    </div>
  )
  if (isPageLink(el.link)) {
    return (
      <PageLink el={el} mode={mode} className={el.linkStyle ? `cv-link--${el.linkStyle}` : ''}>
        {body}
      </PageLink>
    )
  }
  if (el.link && mode === 'read') {
    return (
      <a className={`cv-link${el.linkStyle ? ` cv-link--${el.linkStyle}` : ''}`} href={el.link} target="_blank" rel="noreferrer">
        {body}
      </a>
    )
  }
  return body
}

/**
 * el.fillLeading (đoạn văn do builder đặt): khung chữ được tính theo bản dài hơn trong hai ngôn ngữ, nên bản ngắn hơn
 * (thường là tiếng Nhật) để hở đáy khung. Ở chế độ đọc, đo chữ thật rồi giãn dòng cho vừa khít khung
 * (giới hạn: tiếng Nhật tới 1.95, tiếng Việt tới 1.8) — không để khoảng trắng dưới đoạn văn.
 * Đo lại mỗi khi khung đổi cỡ (ResizeObserver): trang đọc gắn mọi trang từ đầu khi trang còn ẩn (cao 0) — trước 14/11
 * chỉ trang đang mở lúc đổi ngôn ngữ mới được giãn, các trang khác giữ nguyên → cùng trang mà mỗi lần xem một khác.
 */
function useFillLeading(ref, el, lang, on, fixKey) {
  useLayoutEffect(() => {
    const node = ref.current
    if (!on || !node) return
    const base = el.lineHeight || 1.5
    const max = lang === 'ja' ? 1.95 : 1.8
    const fit = () => {
      node.style.lineHeight = String(base)
      const box = node.clientHeight
      let lh = base
      for (let i = 0; i < 3; i++) {
        const ps = node.children
        if (!ps.length || !box) return
        const used = ps[ps.length - 1].getBoundingClientRect().bottom - ps[0].getBoundingClientRect().top
        if (used >= box * 0.985) break
        // khoảng cách đoạn không giãn theo dòng → lặp vài lần cho sát
        lh = Math.min(max, lh * (1 + (box - used) / used))
        node.style.lineHeight = String(lh)
        if (lh >= max) break
      }
      // lỡ vượt khung thì lùi lại một chút
      while (lh > base && node.children.length && node.children[node.children.length - 1].getBoundingClientRect().bottom > node.getBoundingClientRect().bottom + 0.5) {
        lh = Math.max(base, lh - 0.02)
        node.style.lineHeight = String(lh)
      }
    }
    let lastH = -1
    const refit = () => {
      const h = node.clientHeight
      if (!h || h === lastH) return // ẩn (cao 0) hoặc không đổi cỡ: không đo
      lastH = h
      fit()
    }
    refit()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(refit) : null
    ro?.observe(node)
    let alive = true
    // font vừa tải xong: chữ đổi bề rộng → đo lại. fonts.ready chỉ chờ các font đã được gọi lúc đó; bộ chữ (subset) của
    // trang sau chỉ tải khi trang hiện ra → phải nghe cả 'loadingdone' (soát 15/11: lật tuần tự tới tr. 58, đoạn "ヌアは
    // 竹の一種…" giữ cách giãn dòng 1.95 đo bằng font cũ → tràn khỏi khung 1,5 dòng)
    const again = () => {
      if (!alive) return
      lastH = -1
      refit()
    }
    document.fonts?.ready.then(again)
    document.fonts?.addEventListener?.('loadingdone', again)
    return () => {
      alive = false
      ro?.disconnect()
      document.fonts?.removeEventListener?.('loadingdone', again)
      node.style.lineHeight = ''
    }
  }, [ref, el, lang, on, fixKey])
}

/** ảnh trang trí / nền (không chú thích): ở ô thu nhỏ dùng bản thu nhỏ */
function Img({ src, className }) {
  const thumb = useContext(LoadMode) === 'thumb'
  const shown = useThumbSrc(src, thumb)
  return shown ? <img className={className} src={shown} alt="" draggable="false" /> : null
}

const isPageLink = (link) => /^#p\d+$/.test(link || '')

/** link trong sách: "#p12" = lật tới trang 12 (số trang in trên sách) — dòng mục lục, dải công đoạn… */
function PageLink({ el, mode, className = '', children }) {
  const { goToPage } = useContext(MagazineContext)
  const ja = useCanvasLang() === 'ja'
  if (mode !== 'read' || !goToPage || !isPageLink(el.link)) return children
  return (
    <a
      className={`cv-link cv-link--page ${className}`}
      href={el.link}
      aria-label={(Array.isArray(el.alt) ? el.alt[ja ? 1 : 0] : el.alt) || undefined}
      onClick={(e) => {
        e.preventDefault()
        goToPage(Number(el.link.slice(2)) - 1)
      }}
    >
      {children}
    </a>
  )
}

/** ảnh; ở chế độ đọc bấm vào thì mở lightbox (khung phóng to) */
function ImageBody({ el }) {
  const list = useContext(ZoomList)
  const { openLightbox } = useContext(MagazineContext)
  const lang = useCanvasLang()
  const load = useContext(LoadMode)
  // el.srcJa: ảnh riêng cho bản tiếng Nhật (ví dụ logo không kèm chữ tiếng Việt)
  // el.crop = { x, y, z }: ảnh cận một chi tiết (phóng z lần quanh điểm x%, y% của ảnh) — ô "chi tiết" cạnh ảnh lớn
  const c = el.crop
  // phóng quanh điểm (x, y) rồi dời điểm đó về giữa ô (giới hạn để ảnh vẫn phủ kín ô)
  const mid = (v) => Math.min(Math.max(v / 100, 0.5 / (c?.z || 1)), 1 - 0.5 / (c?.z || 1))
  // el.spin = số giây một vòng: xoay chậm mãi. Mốc theo đồng hồ chung (không theo lúc gắn ảnh) → hai nửa một hình
  // vắt qua gáy sách (mỗi trang một nửa) luôn cùng góc, liền một khối
  const [spinDelay] = useState(() => (el.spin ? `-${((performance.now() / 1000) % el.spin).toFixed(2)}s` : undefined))
  const spin = el.spin ? { animation: `cv-spin ${el.spin}s linear ${spinDelay ?? '0s'} infinite` } : null
  const src = useThumbSrc(load === 'off' ? undefined : asset(lang === 'ja' && el.srcJa ? el.srcJa : el.src), load === 'thumb')
  const pic = (
    <img
      className={`cv-img ${spin ? 'is-spin' : ''}`}
      src={src || undefined}
      loading={load === 'lazy' ? 'lazy' : undefined}
      fetchPriority={load === 'warm' ? 'low' : undefined}
      // giải mã ảnh ngay khi tải xong (trước khi lật tới): không thì lần đầu vẽ trang mới mới giải mã → giật đúng lúc lật (27/11)
      onLoad={(e) => e.currentTarget.decode?.().catch(() => {})}
      alt={el.alt || ''}
      draggable="false"
      style={el.blur ? { objectFit: 'cover', objectPosition: el.pos, filter: 'blur(5em) saturate(0.9) brightness(1.04)', transform: 'scale(1.25)' } : c ? { objectFit: 'cover', objectPosition: `${c.x}% ${c.y}%`, transform: `translate(${((0.5 - mid(c.x)) * 100).toFixed(2)}%, ${((0.5 - mid(c.y)) * 100).toFixed(2)}%) scale(${c.z})`, transformOrigin: `${mid(c.x) * 100}% ${mid(c.y) * 100}%` } : { objectFit: el.fit || 'cover', objectPosition: el.pos, ...spin }}
    />
  )
  const img = c ? <span className="cv-crop">{pic}</span> : pic
  const i = list ? list.findIndex((z) => z.id === el.id) : -1
  if (i < 0 || !openLightbox) return img
  return (
    <button type="button" className="cv-zoom" onClick={() => openLightbox(list, i)} aria-label={list[i].caption || t('zoomImage')} title={t('zoomImage')}>
      {img}
    </button>
  )
}

/** Khung ảnh tạm: ghi rõ cần ảnh gì (el.hint / el.hintJa) để nhóm kéo ảnh thật vào thay */
function PhotoPlaceholder({ el }) {
  const lang = useCanvasLang()
  const hint = (lang === 'ja' && el.hintJa) || el.hint
  return (
    <div className="cv-placeholder cv-placeholder--photo">
      <svg className="cv-placeholder__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <rect x="3" y="6" width="18" height="13" rx="2" />
        <circle cx="12" cy="12.5" r="3.4" />
        <path d="M8.5 6l1.4-2h4.2l1.4 2" />
      </svg>
      {hint ? <span className="cv-placeholder__hint">{lang === 'ja' && el.hintJa ? <RubyText text={hint} /> : hint}</span> : <span className="cv-placeholder__hint">画像</span>}
    </div>
  )
}

/** nút "Đọc thêm": trang chỉ để đoạn tóm tắt, toàn văn mục này mở trong khung đọc (el.title/titleJa, el.paras/parasJa) */
function MoreBody({ el, mode }) {
  const lang = useCanvasLang()
  const { openReader } = useContext(MagazineContext)
  const ja = lang === 'ja' && el.parasJa?.length
  const open = () =>
    openReader?.({ title: plainText(ja ? el.titleJa || el.title : el.title), paras: (ja ? el.parasJa : el.paras).map(plainText), lang: ja ? 'ja' : 'vi' })
  return (
    <button type="button" className="cv-more" style={{ '--c': el.color || '#a07a3c' }} onClick={mode === 'read' ? open : undefined} tabIndex={mode === 'read' ? 0 : -1}>
      <svg viewBox="0 0 20 16" aria-hidden="true">
        <path d="M2 3 C 5 1.5, 8 1.5, 10 3 C 12 1.5, 15 1.5, 18 3 L 18 14 C 15 12.5, 12 12.5, 10 14 C 8 12.5, 5 12.5, 2 14 Z M10 3 L10 14" />
      </svg>
      <span>{t('readMore')}</span>
      <i aria-hidden="true">→</i>
    </button>
  )
}

/**
 * {漢字|かんじ} → chữ có phiên âm; cách đọc chỉ hiện khi rê chuột / chạm (canvas.css).
 * ⟪…⟫ → đoạn in nghiêng giữa câu (tên sách / tên bài trong tài liệu tham khảo APA, như Doc của nhóm — GVHD 11/11)
 */
// ── bản tiếng Nhật: tên riêng tiếng Việt có dấu (Lê Văn Tuy, Phạm Trần Canh, Hà Tây…) nằm giữa chữ Nhật. Font Nhật không
// có các chữ ă ạ ầ ư…, trình duyệt lấy riêng từng chữ đó từ font khác → một tên hai kiểu chữ (GVHD 15/11: "lỗi font chữ tên
// ô Phạm Trần Canh", "Lỗi tên nghệ nhân"). Cả cụm chữ Latin có dấu tiếng Việt in bằng font của bản Việt cho đồng đều.
const VN_MARK = /[À-ÃÈ-ÊÌÍÒ-ÕÙÚÝà-ãè-êìíò-õùúýĂăĐđĨĩŨũƠơƯưẠ-ỹ]/
// \u00a0 (dấu cách không ngắt, vd. "Hà\u00a0Đông") nối cụm như dấu cách nhưng cả cụm không xuống dòng giữa chừng
const VN_RUN = /[A-Za-zÀ-ÖØ-öø-ÿĂăĐđĨĩŨũƠơƯưẠ-ỹ]+(?:[ \u00a0'’&.\-–][A-Za-zÀ-ÖØ-öø-ÿĂăĐđĨĩŨũƠơƯưẠ-ỹ]+)*/g
function vnSplit(s, font) {
  if (!font || !VN_MARK.test(s)) return s
  const out = []
  let last = 0
  const vn = (t, k) => (
    <span key={k} className="cv-vn" style={{ fontFamily: fontStack(font) }}>
      {t}
    </span>
  )
  for (const m of s.matchAll(VN_RUN)) {
    if (!VN_MARK.test(m[0])) continue
    // dấu mở （「『 ngay trước và đuôi 新聞 / 電子雑誌 / 氏 + dấu đóng （）」』。、) ngay sau dính vào chữ đầu / chữ cuối của cụm,
    // để dấu ngoặc không đứng lẻ đầu hay cuối dòng (chú thích ảnh 107: “…nhân dân新聞” rồi “）” lẻ). Giữa cụm nhiều chữ vẫn
    // ngắt được ở dấu cách: cả cụm thành một khối thì khối rơi xuống dòng dưới, dòng trên bị giãn chữ thưa (soát 15/11:
    // tr. 101 “2019 年 に は 、「 ハ ノ イ 市 職 人” vì cả “（Nghệ nhân Hà Nội）” xuống dòng)
    const pre = s.slice(last, m.index).match(/[（(「『]+$/)?.[0] ?? ''
    if (m.index - pre.length > last) out.push(s.slice(last, m.index - pre.length))
    // dấu . , : ; ngay sau cụm cũng dính vào chữ cuối (Bản sửa lần 5, tr. 122 [6]: "…văn hoá" cuối dòng, ". Hà Nội" đầu dòng sau)
    const suf = s.slice(m.index + m[0].length).match(/^(?:新聞|電子雑誌|氏)?[）)」』。、.,:;]*/)[0]
    const run = m[0]
    const a = run.indexOf(' ')
    const z = run.lastIndexOf(' ')
    if (a < 0) {
      out.push(
        <span key={m.index} className="cv-nb">
          {pre}
          {vn(run)}
          {suf}
        </span>
      )
    } else {
      out.push(
        <span key={m.index} className="cv-nb">
          {pre}
          {vn(run.slice(0, a))}
        </span>,
        vn(run.slice(a, z + 1), `${m.index}m`),
        <span key={`${m.index}z`} className="cv-nb">
          {vn(run.slice(z + 1))}
          {suf}
        </span>
      )
    }
    last = m.index + run.length + suf.length
  }
  if (!out.length) return s
  if (last < s.length) out.push(s.slice(last))
  return out
}

// ── bản tiếng Nhật: không để một hai chữ cuối đoạn rơi một mình xuống dòng (GVHD 15/11: "Những chỗ còn 1 chữ rơi xuống
// dòng thế này thì ko để nó rơi 1 chữ … nhiều chỗ bị, check kĩ"): bốn chữ cuối đoạn dính liền (không ngắt giữa chúng) →
// dòng cuối luôn có ít nhất bốn chữ; số dòng không đổi nên khung chữ đo sẵn vẫn vừa.
const KEEP = 4
const ATOM = /\{[^{}|]+\|[^{}]+\}|[\s\S]/gu
function keepTail(p) {
  const atoms = p.match(ATOM) ?? []
  const len = (a) => (a.length > 1 && a[0] === '{' ? a.slice(1, a.indexOf('|')).length : 1)
  if (atoms.reduce((n, a) => n + len(a), 0) < KEEP * 4) return null
  let n = 0
  let i = atoms.length
  while (i > 0 && n < KEEP) n += len(atoms[--i])
  const tail = atoms.slice(i).join('')
  if (/[⟪⟫A-Za-zÀ-ỹ\s]/.test(tail)) return null // đuôi là chữ Latin / đường dẫn / tên sách in nghiêng: để nguyên
  return [atoms.slice(0, i).join(''), tail]
}

// font cho cụm chữ tiếng Việt theo kiểu chữ Nhật của khối: chữ có chân (明朝) → Lora (hoặc font tiêu đề của bản Việt),
// chữ không chân → Be Vietnam Pro, chữ viết tay → font viết tay của bản Việt
function vnFontFor(el) {
  const ja = fontOf(el, 'ja')
  const vi = fontOf(el, 'vi')
  if (/Sans|Gothic|Maru/.test(ja)) return 'Be Vietnam Pro'
  if (/Klee|Hand|Kurenaido|Yomogi/.test(ja)) return vi
  if (vi === 'Playfair Display' || vi === 'Cormorant Garamond') return vi
  return 'Lora'
}

// có dòng nào chỉ 1–2 chữ không (không tính phiên âm, khoảng trắng, ký tự nối từ) — đo trên chữ đã dàn thật.
// Dòng cuối (chữ rơi lẻ) và cả dòng giữa đoạn: chú thích hẹp ngắt theo cụm từ, tên người không ngắt được → cụm "する"
// đứng riêng một dòng (chú thích ảnh 59, soát độc lập 15/11)
export function hasShortLine(p) {
  const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
  const chars = []
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.parentElement?.closest('rt, rp')) continue // rp (dấu ngoặc của phiên âm) bị ẩn, toạ độ 0 → đếm vào là sai dòng
    for (let i = 0; i < n.length; i++) if (!/[\s\u2060]/.test(n.data[i])) chars.push([n, i])
  }
  if (chars.length < 12) return 0
  const r = document.createRange()
  const rows = []
  for (const [n, i] of chars) {
    r.setStart(n, i)
    r.setEnd(n, i + 1)
    const b = r.getBoundingClientRect()
    if (!b.height) continue
    const last = rows[rows.length - 1]
    // cùng dòng: lệch dưới nửa chiều cao chữ trên màn hình (đúng cả khi sách thu nhỏ bằng transform)
    if (last && Math.abs(last.top - b.top) < b.height * 0.5) last.n++
    else rows.push({ top: b.top, n: 1 })
  }
  if (rows.length < 2) return 0
  // Doc "sửa thêm 2" (27/11, tr. 72): dòng cuối chỉ còn "ます。" (3 chữ) cũng là chữ rơi lẻ → dòng cuối ≤ 3 chữ
  return rows[rows.length - 1].n <= 3 ? 2 : rows.some((row) => row.n <= 2) ? 1 : 0 // 2: dòng cuối · 1: chỉ dòng giữa
}

// bản Nhật: đoạn nào có dòng chỉ 1–2 chữ (đo thật, sau khi font tải xong) thì khép chữ cả đoạn rất nhẹ để kéo chữ lẻ
// lên dòng trên; vẫn không được thì (khối ngắt theo cụm từ) ngắt từng chữ như sắp chữ Nhật chuẩn; vẫn không được mới giữ
// bốn chữ cuối dính nhau. Đoạn khác để nguyên (soát độc lập 15/11: giữ đuôi ở mọi đoạn làm dòng áp chót giãn chữ hở thấy rõ).
// { [chỉ số đoạn]: '-0.03em' | '-0.06em' | 'wb' | 'keep' | 'skip' }
function useOrphanFix(ref, el, lang) {
  const [fix, setFix] = useState({})
  const key = lang === 'ja' ? `${el.ja}|${el.w}|${el.jaSize ?? el.size}` : ''
  useEffect(() => {
    setFix({})
    if (lang !== 'ja' || el.vertical || !key) return
    let alive = true
    let cur = {}
    const measure = () => {
      const box = ref.current
      // trang chưa mở trong sách lật đang ẩn (không có kích thước) → chưa đo; ResizeObserver gọi lại khi trang hiện ra
      if (!alive || !box || !box.getClientRects().length || !box.offsetWidth) return
      if (document.documentElement.hasAttribute('data-flipping')) return // đang lật: toạ độ chữ lệch, chờ 'book:settled'
      const out = { ...cur }
      ;[...box.children].forEach((p, i) => {
        if (p.tagName !== 'P' || out[i] === 'keep' || out[i] === 'skip' || !hasShortLine(p)) return
        for (const ls of ['-0.03em', '-0.06em']) {
          p.style.letterSpacing = ls
          if (!hasShortLine(p)) {
            out[i] = ls
            return
          }
        }
        p.style.letterSpacing = ''
        if (getComputedStyle(p).wordBreak === 'auto-phrase') {
          p.style.wordBreak = 'normal'
          const ok = !hasShortLine(p)
          p.style.wordBreak = ''
          if (ok) {
            out[i] = 'wb'
            return
          }
        }
        // giữ đuôi chỉ cứu được dòng cuối; dòng giữa không sửa được thì để nguyên ('skip': không đo lại nữa)
        out[i] = hasShortLine(p) === 2 ? 'keep' : 'skip'
      })
      if (JSON.stringify(out) !== JSON.stringify(cur)) setFix((cur = out))
    }
    const later = () => document.fonts.ready.then(() => requestAnimationFrame(measure))
    // font Nhật tải từng phần theo ký tự khi trang hiện ra → bề rộng chữ đổi sau lần đo đầu: đo lại mỗi khi font tải xong
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later)
    if (ref.current) ro?.observe(ref.current)
    document.fonts.addEventListener('loadingdone', later)
    addEventListener('book:settled', later)
    later()
    return () => {
      alive = false
      ro?.disconnect()
      document.fonts.removeEventListener('loadingdone', later)
      removeEventListener('book:settled', later)
    }
  }, [key, lang, el.vertical, ref])
  return fix
}

/** một đoạn chữ của khối: phiên âm, (bản Nhật) tên tiếng Việt cùng một font, (keep) bốn chữ cuối không rơi lẻ */
export function ParaText({ text, el, lang, keep }) {
  if (lang !== 'ja') return <RubyText text={text} />
  const vn = vnFontFor(el)
  if (vn === 'Lora') ensureFont('Lora')
  const cut = keep ? keepTail(String(text)) : null
  if (!cut) return <RubyText text={text} vn={vn} />
  return (
    <>
      <RubyText text={cut[0]} vn={vn} />
      <span className="cv-keep">
        <RubyText text={cut[1]} vn={vn} />
      </span>
    </>
  )
}

export function RubyText({ text, vn }) {
  // "）（" liền nhau (chú thích ảnh: "…ノンラー）（Chạm Sắc）"): mỗi dấu ngoặc toàn khổ tự mang nửa ô trắng nên giữa hai dấu
  // hở như có dấu cách (Doc "sửa thêm 2" mục 17) → dấu mở thứ hai in nửa khổ (halt)
  if (String(text).includes('）（')) {
    return String(text)
      .split('）（')
      .map((seg, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <>
              ）<span className="cv-halt">（</span>
            </>
          )}
          <RubyText text={seg} vn={vn} />
        </Fragment>
      ))
  }
  if (String(text).includes('⟪')) {
    return String(text)
      .split(/(⟪[^⟪⟫]*⟫)/)
      .filter(Boolean)
      .map((seg, i) =>
        seg.startsWith('⟪') ? (
          <em key={i} className="cv-it">
            <RubyText text={seg.slice(1, -1)} vn={vn} />
          </em>
        ) : (
          <RubyText key={i} text={seg} vn={vn} />
        )
      )
  }
  const parts = parseRuby(text)
  if (parts.length === 1 && typeof parts[0] === 'string') return vnSplit(text, vn)
  return parts.map((p, i) =>
    typeof p === 'string' ? (
      <Fragment key={i}>{vnSplit(p, vn)}</Fragment>
    ) : (
      <ruby key={i} tabIndex={0} data-rt={p.ruby}>
        {p.base}
        <rp>(</rp>
        <rt>{p.ruby}</rt>
        <rp>)</rp>
      </ruby>
    )
  )
}

function ShapeBody({ el }) {
  const { w, h } = el
  const sw = el.stroke ? el.strokeWidth || 1 : 0
  const common = {
    fill: el.fill || 'none',
    stroke: el.stroke || 'none',
    strokeWidth: sw,
    strokeDasharray: el.dash || undefined, // nét đứt kiểu "đường khâu" nón
  }
  let shape
  if (el.shape === 'ellipse') shape = <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} {...common} />
  else if (el.shape === 'triangle') shape = <polygon points={`0,${h} ${w / 2},0 ${w},${h}`} {...common} />
  else shape = <rect x="0" y="0" width={w} height={h} rx={el.radius || 0} {...common} />
  return (
    <svg className="cv-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      {shape}
    </svg>
  )
}

function LineBody({ el }) {
  const { w, h } = el
  return (
    <svg className="cv-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <line x1={el.x1 * w} y1={el.y1 * h} x2={el.x2 * w} y2={el.y2 * h} stroke={el.stroke} strokeWidth={el.strokeWidth || 1} strokeDasharray={el.dash || undefined} />
    </svg>
  )
}

/** chưa có ảnh bìa → để trình duyệt hiện một khung hình đầu video (#t=…) thay cho khung đen */
const firstFrame = (src) => (src.startsWith('data:') ? src : `${src}#t=0.5`)

function VideoBody({ el, mode, visible }) {
  const load = useContext(LoadMode)
  const { onPageAudioPlay, onPageAudioStop } = useContext(MagazineContext)
  // soát đọc lần đầu 05/11: thanh điều khiển mặc định của trình duyệt hiện sẵn trên ảnh bìa trông thô → ảnh bìa + nút ▶
  // tròn màu son; bấm mới phát (nhạc nền tạm dừng) và mới hiện thanh điều khiển
  const [started, setStarted] = useState(false)
  const vref = useRef(null)
  useEffect(() => {
    if (visible) return
    vref.current?.pause()
    setStarted(false) // lật quay lại: lại là ảnh bìa + nút ▶ (soát vòng 8)
  }, [visible])
  if (load === 'off' || load === 'warm') return <div className="cv-video-ph" />
  if (mode !== 'read' || !el.src) {
    // editor: chỉ hiển thị (bấm/kéo để chọn); xem video bằng nhấp đúp hoặc nút "Xem video"
    return (
      <div className="cv-video-ph">
        {el.poster ? (
          <Img src={asset(el.poster)} />
        ) : (
          el.src && <video src={firstFrame(asset(el.src))} preload="metadata" muted playsInline tabIndex={-1} />
        )}
        <span className="cv-video-ph__icon" aria-hidden="true" />
      </div>
    )
  }
  return (
    <div className="cv-video-wrap">
      <video
        ref={vref}
        className="cv-video"
        src={el.poster ? asset(el.src) : firstFrame(asset(el.src))}
        poster={el.poster ? asset(el.poster) : undefined}
        preload={el.poster ? 'none' : 'metadata'}
        playsInline
        controls={started}
        onPlay={() => onPageAudioPlay?.()}
        onPause={() => onPageAudioStop?.()}
        onEnded={() => onPageAudioStop?.()}
      />
      {!started && (
        <button
          type="button"
          className="cv-video-play"
          data-no-flip=""
          aria-label={t('playVideo')}
          onClick={() => {
            setStarted(true)
            vref.current?.play().catch(() => {})
          }}
        >
          <span className="cv-video-play__icon" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

const STACKS = {
  'Noto Sans JP': "'Noto Sans JP', 'Hiragino Kaku Gothic ProN', sans-serif",
  'Noto Serif JP': "'Noto Serif JP', 'Hiragino Mincho ProN', serif",
  'Playfair Display': "'Playfair Display', 'Noto Serif JP', serif",
  'Be Vietnam Pro': "'Be Vietnam Pro', 'Noto Sans JP', sans-serif",
}

export function fontStack(name) {
  return STACKS[name] || `'${name}', 'Noto Sans JP', sans-serif`
}

/** Độ sáng của màu nền (0–255) — để chọn màu số trang */
export function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '')
  if (!m) return 255
  const n = parseInt(m[1], 16)
  return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)
}

export { PAGE_W, PAGE_H }
