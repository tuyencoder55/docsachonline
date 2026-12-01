# CODEMAP

> File này **tự sinh** bởi `python tools/codemap.py`. Không sửa tay.
> **AI: đọc file này TRƯỚC.** Chỉ mở file khi thật cần, và dùng số dòng bên dưới để đọc đúng đoạn (Read với offset/limit).

## Việc gì thì mở file nào

| Muốn... | Mở |
|---|---|
| Nhập thêm sách từ file của chủ dự án | `tools/import_book.py` (lệnh), `tools/adapters/local.py` |
| Sửa cách tách chương, gộp dòng | `tools/clean.py` |
| Thêm nguồn sách mới | `tools/adapters/__init__.py` (hợp đồng) và `.agent/workflows/04-add-source-adapter.md` |
| Đổi cách kiểm tra dữ liệu | `tools/verify.py` |
| Đẩy lên GitHub | `tools/sync.py` |
| Biết định dạng file chương, meta | `.agent/rules/03-data-format.md` |
| Biết quy định giấy phép, nguồn | `.agent/rules/02-sources-and-licenses.md` |
| Đăng nhập, gửi sách chờ duyệt, kệ chung, dashboard | `supabase/schema.sql`, `.agent/rules/06-auth-and-security.md`, `.agent/workflows/06-auth-dashboard.md` |
| Chuyển PDF/txt thành chương trên trình duyệt | `src/clean.ts`, `lib/clean.js` (khớp `tools/clean.py`) |
| Giao diện & Logic ứng dụng (Vite + TypeScript) | `index.html`, `src/*.ts`, `src/styles/*.css`, `.env.example` |

## Luồng dữ liệu

```
inbox/ (file của chủ dự án) → import_book.py → chapters/book-N.js + data/meta/book-N.json (+ covers/)
        → build_index.py → books.json → verify.py → sync.py → GitHub → Vercel
```

## KHÔNG mở nguyên file (rất tốn token)

- `chapters/book-N.js`: mỗi file là cả cuốn sách (hàng trăm KB, dòng rất dài). Xem một đoạn nhỏ bằng:
  `python -c "import sys; sys.path.insert(0,'tools'); from common import read_chapter_file as r; t,ti=r('chapters/book-1.js'); print(ti); print(t['1'][:800])"`
- `books.json`, `data/meta/*.json`: `python tools/verify.py` đã tóm tắt; chỉ mở khi sửa định dạng.
- `covers/`, `inbox/`: không đọc.
- Python và HTML: dùng số dòng trong bản đồ dưới đây để đọc từng đoạn.

## Python (tools/)

### `tools/adapters/__init__.py`  (17 dòng)
Mỗi file trong thư mục này là một "nguồn sách" (adapter).

### `tools/adapters/local.py`  (79 dòng)
Nguồn: file trên máy (txt, docx, pdf có chữ). Dùng cho file của chính anh.
- `fetch(ref, **opts)` (dòng 49)

### `tools/build_index.py`  (29 dòng)
Tạo lại books.json từ data/meta/book-*.json.
- `build()` (dòng 15)
- `render(data)` (dòng 19)
- `main()` (dòng 23)

### `tools/clean.py`  (128 dòng)
Làm sạch chữ: gộp dòng bị ngắt theo trang in thành đoạn văn, tách chương.
Hằng số: `TERMINAL`, `DIALOGUE_START`, `DEFAULT_CHAPTER_PATTERN`
- `normalize(text)` (dòng 17): Chuẩn hóa xuống dòng: tối đa 1 dòng trống giữa các đoạn, lọc số trang & rác bản in đầu/cuối PDF.
- `unwrap(text)` (dòng 45): Gộp các dòng bị ngắt cứng (từ PDF, bản in) lại thành đoạn văn.
- `split_chapters(raw, pattern, min_chars)` (dòng 78): Tách văn bản thô thành chương theo dòng tiêu đề.
- `chunk_by_size(text, target)` (dòng 100): Không tìm thấy tiêu đề chương: chia theo độ dài, cắt ở ranh giới đoạn.
- `convert_text(raw, wrapped, pattern)` (dòng 115): Từ văn bản thô ra danh sách chương sạch (tiêu đề, nội dung). Cùng thuật toán với lib/clean.js.

### `tools/codemap.py`  (231 dòng)
Tạo CODEMAP.md: bản đồ ngắn của dự án để AI đọc thay vì mở từng file (tiết kiệm token).
Hằng số: `CODEMAP`, `HEADER`
- `python_section()` (dòng 83)
- `html_section()` (dòng 138): Liệt kê module và hàm trong index.html, src/*.ts và lib/*.js (số dòng + mục đích).
- `agent_section()` (dòng 191)
- `render()` (dòng 213)
- `main()` (dòng 218)

### `tools/common.py`  (80 dòng)
Hàm dùng chung cho các công cụ nhập sách.
Hằng số: `ROOT`, `CHAPTERS_DIR`, `COVERS_DIR`, `META_DIR`, `BOOKS_JSON`, `ALLOWED_LICENSES`, `USER_AGENT`
- `http_get(url, params, binary, timeout, pause)` (dòng 25): Tải một URL. Nghỉ một chút sau mỗi lần để không làm nặng máy chủ người ta.
- `load_all_meta()` (dòng 36)
- `next_id()` (dòng 45)
- `write_chapter_file(book_id, chapters)` (dòng 55): Ghi chapters/book-N.js. chapters là danh sách (tiêu đề, nội dung).
- `read_chapter_file(path)` (dòng 69): Đọc lại file chương, trả về (texts, titles). Dùng cho verify.

### `tools/import_book.py`  (128 dòng)
Nhập một cuốn sách vào thư viện.
Hằng số: `ADAPTERS`
- `save_cover(book_id, data)` (dòng 31): Lưu bìa nhỏ gọn. Có Pillow thì cắt viền trắng thừa và đổi sang webp 400px; không có thì bỏ qua bìa.
- `main()` (dòng 52)

### `tools/sync.py`  (66 dòng)
Đồng bộ lên GitHub: dựng lại books.json và CODEMAP.md, kiểm tra, commit, push.
Hằng số: `PY`
- `run(cmd, check)` (dòng 22)
- `main()` (dòng 26)

### `tools/verify.py`  (136 dòng)
Kiểm tra toàn bộ dữ liệu. Thoát mã 1 nếu có lỗi (dùng cho GitHub Action).
- `err(msg)` (dòng 25)
- `warn(msg)` (dòng 29)
- `main()` (dòng 33)

## Web (TypeScript & JavaScript)

### `index.html`  (880 dòng)
Giao diện kệ sách gỗ 3D và trình đọc sách lật trang 3D (3D Flipbook Reader).

### `src/admin.ts`  (1540 dòng)
Bảng điều khiển Quản trị viên (Dashboard 6 phân mục, KPI trực tuyến, quản lý sách & tài khoản SaaS).
- `switchAdminSection(sec)` (dòng 67)
- `renderAdminCatalogTable(allBooks, allProfiles, readCounts)` (dòng 91)
- `renderAdminDashboard()` (dòng 425)
- `renderAdminUsersSection(allProfiles, allBooks, allFeedbacks)` (dòng 1068)
- `setCreateUserAlert(type, msg)` (dòng 1397)
- `openCreateUserModal()` (dòng 1409)
- `closeCreateUserModal()` (dòng 1419)
- `submitAdminCreateUser(e)` (dòng 1423)
- `adminUpdateBook(b, patch)` (dòng 1482)
- `adminUpdateProfile(uid, patch)` (dòng 1501)
- `adminResetPassword(u)` (dòng 1515)

### `src/annotations.ts`  (971 dòng)
Bộ Cọ Highlight 4 màu & Bút Viết Tay / Ghi chú dưới chân quyển sách, vẽ trên trang 3D và đồng bộ Supabase.
- `registerAnnotationCallbacks(cbs)` (dòng 33)
- `getBookKeyForCloud(b)` (dòng 47)
- `cloudKeyToLocalBookId(bookKey)` (dòng 54)
- `ensureAnnotationsMap()` (dòng 58)
- `getBookAnnotations(bookId)` (dòng 65)
- `getChapterAnnotations(bookId, chapter)` (dòng 71)
- `getTotalAnnotationsCount()` (dòng 78)
- `updateAnnotationCountersUI()` (dòng 86)
- `syncAnnotationsFromSupabase()` (dòng 105)
- `upsertAnnotationCloud(book, ann)` (dòng 149)
- `deleteAnnotationCloud(ann)` (dòng 190)
- `saveOrMergeAnnotation()` (dòng 197)
- `deleteAnnotationById(book, annId)` (dòng 281)
- `renderParagraphWithAnnotations(pEl, text, charStart, charEnd, chapterAnns)` (dòng 294)
- `getOffsetInsideParagraph(pEl, targetContainer, targetOffset)` (dòng 370)
- `walk(node)` (dòng 378)
- `findParentAnnotatedParagraph(node)` (dòng 411)
- `extractSelectionOffsets()` (dòng 426)
- `setPenTrayOpen(open)` (dòng 468)
- `setAnnotationTool(tool)` (dòng 482)
- `setHighlightColor(color)` (dòng 503)
- `setInkPenColor(color)` (dòng 515)
- `setInkPenWidth(width)` (dòng 521)
- `syncPenTrayUI()` (dòng 527)
- `syncModalColorSwatches()` (dòng 598)
- `openNoteEditorForDraft(draft)` (dòng 604)
- `openNoteEditorForExisting(ann)` (dòng 626)
- `closeNoteEditorModal()` (dòng 650)
- `submitNoteEditorModal(e)` (dòng 656)
- `triggerQuickPageNote()` (dòng 680)
- `renderNotesDrawerList(container)` (dòng 700)
- `bindAnnotationEvents()` (dòng 826)

### `src/auth.ts`  (714 dòng)
Xác thực tài khoản bằng Tên đăng nhập, phân quyền phiên làm việc, đổi mật khẩu và gắn sự kiện hệ thống.
- `initSupabaseClient()` (dòng 57)
- `refreshAuthSession()` (dòng 72)
- `showAuthLoginForm(mode)` (dòng 193)
- `showAuthStatusGate(kind, title, msg)` (dòng 205)
- `switchAuthPortalMode(mode)` (dòng 223)
- `setAuthAlert(type, msg)` (dòng 241)
- `switchMainTab(rawTab)` (dòng 253)
- `setChangePassAlert(type, msg)` (dòng 287)
- `openChangePassModal()` (dòng 299)
- `closeChangePassModal()` (dòng 308)
- `submitChangePassword(e)` (dòng 312)
- `bindStep4Events()` (dòng 354)

### `src/clean.ts`  (202 dòng)
Chuyển văn bản thô (PDF/TXT) thành các chương sạch ngay trên trình duyệt (bản TypeScript khớp tools/clean.py).
- `median(nums)` (dòng 12)
- `normalize(text)` (dòng 18)
- `unwrap(text)` (dòng 49)
- `splitChapters(raw, pattern, minChars)` (dòng 76)
- `chunkBySize(text, target)` (dòng 101)
- `isEssayHeadingLine(s)` (dòng 123)
- `splitEssayChapters(raw, minChars)` (dòng 141)
- `convertText(raw, opts)` (dòng 167)
- `toBookJson(chapters)` (dòng 194)

### `src/comic.ts`  (1341 dòng)
Xử lý Truyện tranh (Manga/Webtoon) & Truyện chữ có ảnh minh họa — giải nén ZIP/CBZ, nén WebP, trích ảnh PDF và quét kho ảnh GitHub.
- `makeImgToken(key)` (dòng 24)
- `parseImgToken(para)` (dòng 28)
- `detectBookKindFromData(data)` (dòng 36)
- `naturalCompare(a, b)` (dòng 49)
- `denoiseCanvasAndEncodeWebp(canvas, ctx, preset)` (dòng 63)
- `compressImageBlobToWebp(srcBlob, preset)` (dòng 125)
- `createCoverThumbnailDataUrl(srcBlob)` (dòng 152)
- `blobToDataUrl(blob)` (dòng 171)
- `inflateRawBytes(compressed)` (dòng 186)
- `unpackZipImageEntries(file)` (dòng 216)
- `buildComicFromImageFiles(entries, onProgress?, preset)` (dòng 290)
- `extractComicFromPdfFile(file, onProgress?, preset)` (dòng 375)
- `extractIllustratedBookFromPdf(file, wrapped, onProgress?)` (dòng 467)
- `encodePathSegments(relPath)` (dòng 590)
- `importComicFromGithubOrUrls(rawInput)` (dòng 597)
- `resolveBookImageTarget(imgKey, targetBook?)` (dòng 760)
- `resolveBookImageSrc(imgKey, targetBook?)` (dòng 796)
- `prefetchComicImages(imgKeys)` (dòng 834)
- `hydrateReaderImageElement(imgEl, imgKey, targetBook?)` (dòng 841)
- `openImageLightbox(src)` (dòng 899)
- `closeImageLightbox()` (dòng 907)
- `bindComicLightboxEvents()` (dòng 912)
- `crc32Bytes(bytes)` (dòng 936)
- `slugifyFolderName(raw)` (dòng 944)
- `exportComicPayloadAsZip(rawTitle, payload)` (dòng 956)
- `normalizeGithubRepoSlug(raw)` (dòng 1057)
- `loadGithubDataRepoConfig()` (dòng 1069)
- `saveGithubDataRepoConfig(cfg)` (dòng 1082)
- `ghApiFetch(url, token, init?)` (dòng 1095)
- `blobToBase64Raw(blob)` (dòng 1107)
- `ensureGithubRepoMainBranchReady(owner, repo, token)` (dòng 1117)
- `verifyAndInitGithubDataRepo(rawRepo, rawToken)` (dòng 1201)
- `pushComicImagesToGithubRepo(bookTitle, bookId, imageBlobs, cfg, onProgress?)` (dòng 1215)

### `src/config.ts`  (138 dòng)
Quản lý biến môi trường (.env / Vercel) và các hằng số cấu hình kệ sách, bảng màu, thể loại.
- `ensureRuntimeConfig()` (dòng 13)

### `src/feedback.ts`  (1438 dòng)
Tải sách thành viên (PDF.js + clean.ts), lưu trữ đồng bộ và hộp thư góp ý / phản hồi Admin.
- `loadCachedBookMetaMap()` (dòng 60)
- `saveCachedBookMeta(rawId, meta)` (dòng 68)
- `updateAdminBadgeCount()` (dòng 78)
- `loadSupabaseBooksAndProgress()` (dòng 86)
- `loadLocalUserBooks()` (dòng 141)
- `saveLocalUserBooks()` (dòng 170)
- `enrichSharedBookCoversInBackground()` (dòng 181)
- `renderUploadPreviewUI(defaultTitle, payload)` (dòng 215)
- `getSelectedComicQuality()` (dòng 281)
- `handleExportPendingComicZip()` (dòng 287)
- `handleSelectedBookFiles(fileList)` (dòng 321)
- `handleSelectedBookFile(file)` (dòng 491)
- `handleScanGithubComic()` (dòng 495)
- `switchUploadSourceTab(mode)` (dòng 527)
- `syncGithubDataStorageBarUI()` (dòng 537)
- `toggleGithubDataConfigDrawer()` (dòng 581)
- `handleSaveGithubDataConfig()` (dòng 588)
- `handleClearGithubDataConfig()` (dòng 632)
- `submitPendingUserBook()` (dòng 647)
- `renderMyBooksList()` (dòng 812)
- `deleteUserBook(b, byAdmin)` (dòng 926)
- `loadLocalFeedbacks()` (dòng 958)
- `saveLocalFeedbacks(list)` (dòng 967)
- `getSeenReplyIds()` (dòng 975)
- `updateUserFeedbackBadge()` (dòng 984)
- `markFeedbackRepliesSeen()` (dòng 999)
- `loadMyFeedbacks()` (dòng 1009)
- `submitUserFeedback(e)` (dòng 1024)
- `buildFeedbackCard(f, opts)` (dòng 1082)
- `renderMyFeedbacks()` (dòng 1227)
- `renderAdminFeedbacks(list)` (dòng 1242)
- `adminReplyFeedback(f, text)` (dòng 1332)
- `adminDeleteFeedback(f)` (dòng 1354)
- `previewUserBookContent(b)` (dòng 1369)

### `src/ink.ts`  (582 dòng)
Bút viết tay trực tiếp lên trang sách 3D (hỗ trợ Apple Pencil / S-Pen cảm ứng lực, ngón tay & chuột), tẩy nét và đồng bộ Cloud.
- `registerInkChangedCallback(cb)` (dòng 23)
- `getBookCloudKey(b)` (dòng 27)
- `cloudKeyToLocalId(bookKey)` (dòng 34)
- `ensureInkMap()` (dòng 38)
- `getBookInkStrokes(bookId)` (dòng 45)
- `getPageInkStrokes(bookId, chapter, page)` (dòng 50)
- `resolveInkStrokeCssColor(colorKey)` (dòng 58)
- `drawSingleStroke(ctx, stroke, w, h)` (dòng 66)
- `renderInkCanvasForPage(canvasId, chapter, pageIdx)` (dòng 145)
- `syncPageInkToSupabase(book, chapter, page)` (dòng 186)
- `loadInkStrokesFromSupabase()` (dòng 239)
- `undoLastInkStrokeOnCurrentSpread()` (dòng 277)
- `clearPageInkStrokes(book, chapter, page)` (dòng 310)
- `eraseStrokesAtPoint(book, chapter, page, nx, ny, radiusNormX, radiusNormY)` (dòng 324)
- `bindInteractiveInkCanvas(canvasId)` (dòng 360)
- `getBookInkPageGroups(bookId)` (dòng 554)

### `src/main.ts`  (58 dòng)
Điểm khởi chạy ứng dụng Vite + TypeScript, nạp CSS và kết nối toàn bộ các module.
- `initLibrary()` (dòng 31)

### `src/pdf.ts`  (649 dòng)
Trích xuất chữ PDF chuẩn tọa độ 2D, ghép chữ cái lớn Drop-Cap và khôi phục âm tiết tiếng Việt bị rời.
- `loadPdfJs()` (dòng 14)
- `numericMedian(nums)` (dòng 31)
- `attachDropCap(dropRaw, targetLine)` (dòng 39)
- `isAllCapsEssayHeading(line)` (dòng 61)
- `repairBrokenVietnamesePdfSpacing(text)` (dòng 81)
- `repairDetachedDropCaps(text)` (dòng 165)
- `healUserBookContent(data)` (dòng 219)
- `joinGlyphsOnLine(items)` (dòng 323)
- `extractTextFromPdfFile(file, onProgress?)` (dòng 359)

### `src/reader.ts`  (1354 dòng)
Trình đọc sách lật trang 3D (3D Flipbook), chia trang động, cuộn dọc, mục lục và dấu trang.
- `loadBookScript(b)` (dòng 63)
- `openBook(b)` (dòng 99)
- `closeReader()` (dòng 142)
- `paginateCurrentChapter()` (dòng 155)
- `renderPageBlocks(container, blocks)` (dòng 317)
- `openChapterAtCharOffset(chapNum, charOffset)` (dòng 363)
- `openChapter(chapNum, targetPageIdx)` (dòng 393)
- `renderCurrentSpread()` (dòng 423)
- `renderScrollReader()` (dòng 491)
- `canTurnNext()` (dòng 622)
- `canTurnPrev()` (dòng 631)
- `flipNextPage()` (dòng 637)
- `flipPrevPage()` (dòng 650)
- `prepareFlipSession(direction)` (dòng 663)
- `setFlipProgress(session, rawProgress)` (dòng 815)
- `animateFlipTo(session, targetProgress, shouldCommit)` (dòng 852)
- `stepFrame(now)` (dòng 864)
- `finishFlipSession(session, shouldCommit)` (dòng 885)
- `getBookKey(b)` (dòng 908)
- `saveReadingProgress()` (dòng 915)
- `toggleBookmark(e?)` (dòng 945)
- `updateBookmarkRibbon()` (dòng 975)
- `openDrawer(mode)` (dòng 1004)
- `closeDrawer()` (dòng 1014)
- `renderDrawerList()` (dòng 1019)
- `updateModeButtons()` (dòng 1081)
- `bindReaderEvents()` (dòng 1092)
- `onPointerDown(e, forcedDir)` (dòng 1258)
- `onPointerMove(e)` (dòng 1292)
- `onPointerUp(e)` (dòng 1312)

### `src/shelf.ts`  (902 dòng)
Kệ sách gỗ 3D chia theo Thể loại (5 cuốn / kệ + Xem tất cả) và bố cục 3 cột Góc đọc sách.
- `getShelfDisplayBooks()` (dòng 24)
- `updateLibraryHeaderCount()` (dòng 47)
- `splitTitleToLines(rawTitle)` (dòng 59)
- `toSpecBookObject(b, idx)` (dòng 78)
- `matchShelfFilter(b, filterKey)` (dòng 103)
- `renderShelfLeftRail(allItems)` (dòng 113)
- `renderShelfRightRail(filteredItems)` (dòng 343)
- `inspectSpineItem(item, filteredItems)` (dòng 486)
- `renderBookshelf()` (dòng 492)
- `togglePullBook(item)` (dòng 766)
- `createBookCard(item)` (dòng 798)

### `src/state.ts`  (337 dòng)
Trạng thái trung tâm của ứng dụng, hàm tiện ích DOM, giao diện Sáng/Tối và chuẩn hóa định dạng.
- `showSpineToast(msg)` (dòng 137)
- `loadPrefs()` (dòng 152)
- `savePrefs()` (dòng 168)
- `applyUiTheme(uiTheme)` (dòng 176)
- `applyPaperTheme(paper)` (dòng 186)
- `applyFontSize(size)` (dòng 196)
- `applyLineHeight(lh)` (dòng 206)
- `applyReaderFont(fontKey)` (dòng 217)
- `isSinglePageLayout()` (dòng 228)
- `isSupabaseConfigured()` (dòng 232)
- `isApprovedUser()` (dòng 236)
- `isAdminUser()` (dòng 240)
- `usernameToInternalEmail(rawUsername, domain)` (dòng 248)
- `normalizeInternalPassword(rawPass)` (dòng 260)
- `formatFriendlyAuthError(errMsg)` (dòng 265)
- `getProfileUsername(p)` (dòng 283)
- `getProfileFullName(p)` (dòng 290)
- `formatPrettyName(raw)` (dòng 295)
- `formatShortDateVN(iso)` (dòng 305)
- `formatDateTime(iso)` (dòng 311)
- `inferBookCategory(b)` (dòng 324)

### `src/timer.ts`  (193 dòng)
Bộ đếm giờ đọc sách trực tiếp trên trình đọc 3D và theo dõi lượt truy cập / người đọc trực tuyến Realtime.
- `getTodayKey()` (dòng 6)
- `formatClockMMSS(sec)` (dòng 17)
- `formatDurationCompactVN(sec)` (dòng 28)
- `ensureReadingStats()` (dòng 37)
- `updateReaderTimerUI()` (dòng 46)
- `startReadingTimer()` (dòng 71)
- `flushReadingTimeDelta()` (dòng 101)
- `stopReadingTimer(syncPresence)` (dòng 115)
- `initVisitAndPresence()` (dòng 124)
- `syncRealtimePresence()` (dòng 158)
- `getLivePresenceSummary()` (dòng 173)

### `src/types.ts`  (224 dòng)
Định nghĩa toàn bộ kiểu dữ liệu TypeScript cho sách, kệ sách, trình đọc 3D, tài khoản và Dashboard.

### `src/typography.ts`  (122 dòng)
Module tùy chỉnh chữ đọc sách (tăng/giảm cỡ chữ 14–30px, thanh trượt, giãn dòng, phông chữ) giữ nguyên vị trí đọc.
- `syncTypographyControlsUI()` (dòng 11)
- `toggleTypographyPopover(forceOpen?)` (dòng 38)
- `bindTypographyEvents(reopenKeepingOffset)` (dòng 48)

### `lib/clean.js`  (132 dòng)
Chuyển văn bản thô (lấy từ PDF hoặc txt) thành các chương sạch ngay trên trình duyệt. Cùng thuật toán với tools/clean.py.
- `median(nums)` (dòng 15)
- `normalize(text)` (dòng 22)
- `unwrap(text)` (dòng 50)
- `splitChapters(raw, pattern, minChars)` (dòng 70)
- `chunkBySize(text, target)` (dòng 92)
- `convertText(raw, { wrapped)` (dòng 109)
- `toBookJson(chapters)` (dòng 127)

## Rules, workflows, skills (.agent/)

**rules**
- `.agent/rules/01-project-overview.md`: Tổng quan dự án
- `.agent/rules/02-sources-and-licenses.md`: Nguồn dữ liệu
- `.agent/rules/03-data-format.md`: Định dạng dữ liệu (không đổi tùy tiện)
- `.agent/rules/04-step-gates.md`: Làm từng bước, dừng để chủ dự án duyệt
- `.agent/rules/05-token-saving.md`: Tiết kiệm token (BẮT BUỘC)
- `.agent/rules/06-auth-and-security.md`: Đăng nhập, gửi sách chờ duyệt, kệ chung và dashboard (bước 4)

**workflows**
- `.agent/workflows/01-import-data.md`: /01-import-data — Chuẩn bị dữ liệu
- `.agent/workflows/02-verify-web.md`: /02-verify-web — Đưa dữ liệu lên web kiểm tra
- `.agent/workflows/03-build-ui.md`: /03-build-ui — Xây giao diện thật
- `.agent/workflows/04-add-source-adapter.md`: /04-add-source-adapter — Thêm một nguồn sách mới
- `.agent/workflows/05-sync-to-github.md`: /05-sync-to-github — Đưa sách mới lên GitHub và web
- `.agent/workflows/06-auth-dashboard.md`: /06-auth-dashboard — Đăng nhập, gửi sách chờ duyệt, kệ chung, dashboard (bước 4)

**skills**
- `.agent/skills/book-importer/SKILL.md`: Nhập một cuốn sách vào thư viện bằng tools/import_book.py từ file của chủ dự án (txt/docx/pdf). Dùng khi cần thêm sách mới.
- `.agent/skills/codemap/SKILL.md`: Dùng CODEMAP.md để tìm đúng file và đúng dòng cần sửa mà không phải mở cả dự án, và cập nhật lại bản đồ sau khi sửa code. Dùng ở đầu mọi ...
- `.agent/skills/data-verifier/SKILL.md`: Kiểm tra chất lượng dữ liệu sách bằng tools/verify.py và đọc thử bằng mắt trước khi sang bước 2 hoặc trước khi push. Dùng sau mỗi lần nhậ...
- `.agent/skills/text-cleaner/SKILL.md`: Xử lý chữ khi nhập sách bị sai: chương tách sai, dòng bị ngắt cứng, rác đầu/cuối, lỗi bảng mã. Dùng khi dry-run hoặc verify báo số chương...
