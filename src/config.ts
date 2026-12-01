// Mục đích: Quản lý biến môi trường (.env / Vercel) và các hằng số cấu hình kệ sách, bảng màu, thể loại.
import type { AdminSectionKey, SpinePalette } from "./types";

export const WEB_CONFIG = {
  SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL || window.__WEB_CONFIG__?.SUPABASE_URL || "",
  SUPABASE_ANON_KEY: import.meta.env.VITE_SUPABASE_ANON_KEY || window.__WEB_CONFIG__?.SUPABASE_ANON_KEY || "",
  REQUIRE_AUTH:
    import.meta.env.VITE_REQUIRE_AUTH !== undefined
      ? import.meta.env.VITE_REQUIRE_AUTH !== "false"
      : Boolean(window.__WEB_CONFIG__?.REQUIRE_AUTH ?? true)
};

export async function ensureRuntimeConfig(): Promise<void> {
  if (WEB_CONFIG.SUPABASE_URL && WEB_CONFIG.SUPABASE_ANON_KEY) return;
  if (!window.__WEB_CONFIG__) {
    await new Promise<void>((resolve) => {
      const s = document.createElement("script");
      s.src = "web-config.js";
      s.onload = () => resolve();
      s.onerror = () => resolve();
      document.head.append(s);
    });
  }
  if (window.__WEB_CONFIG__) {
    WEB_CONFIG.SUPABASE_URL = WEB_CONFIG.SUPABASE_URL || window.__WEB_CONFIG__.SUPABASE_URL || "";
    WEB_CONFIG.SUPABASE_ANON_KEY =
      WEB_CONFIG.SUPABASE_ANON_KEY || window.__WEB_CONFIG__.SUPABASE_ANON_KEY || "";
    if (
      import.meta.env.VITE_REQUIRE_AUTH === undefined &&
      window.__WEB_CONFIG__.REQUIRE_AUTH !== undefined
    ) {
      WEB_CONFIG.REQUIRE_AUTH = Boolean(window.__WEB_CONFIG__.REQUIRE_AUTH);
    }
  }
}

export const STORE_KEY = "book_reader_kit_v2_prefs";
export const LOCAL_USER_BOOKS_KEY = "book_reader_kit_v2_local_user_books";
export const LOCAL_FEEDBACKS_KEY = "book_reader_kit_v2_local_feedbacks";
export const FEEDBACK_SEEN_KEY = "book_reader_kit_v2_feedback_seen";
export const SITE_VISITS_KEY = "book_reader_kit_v2_site_visits";
export const SESSION_VISITED_KEY = "book_reader_kit_v2_session_counted";
export const GITHUB_DATA_CFG_KEY = "book_reader_kit_v2_gh_data_cfg";
export const DEFAULT_GITHUB_DATA_REPO = "tuyenvibecode/data-truyen";

export const INTERNAL_AUTH_DOMAIN = "tusach3d.vn";
export const LEGACY_AUTH_DOMAIN = "tusach.local";
export const DEFAULT_RESET_PASSWORD = "123456aA@";

export const BOOKS_PER_SHELF = 5;
export const SHELVES_PER_PAGE = 3;
export const BOOKS_PER_PAGE = BOOKS_PER_SHELF * SHELVES_PER_PAGE;
// Tắt sách mẫu (DEMO_SHELF_TARGET = 0): chỉ hiển thị sách thật trong thư viện & kệ chung
export const DEMO_SHELF_TARGET = 0;
export const ADMIN_CATALOG_PER_PAGE = 10;

export const BOOK_CATEGORIES: string[] = [
  "Kỹ năng & Sống đẹp",
  "Văn học Việt Nam",
  "Kinh điển Thế giới",
  "Tiểu thuyết Chọn lọc",
  "Tri thức & Nhân sinh",
  "Truyện tranh & Manga",
  "Light Novel & Minh họa"
];

export const SPINE_PALETTES: SpinePalette[] = [
  { bg: "#6D3D6E", fg: "#E6B970", sky: "#5C3863", hill: "#2C1A33", sun: "#F2C97D" },
  { bg: "#2E5244", fg: "#EFE6D5", sky: "#8CB8A8", hill: "#1D382E", sun: "#FFF2B2" },
  { bg: "#AD2330", fg: "#F2D6D6", sky: "#C83E4B", hill: "#6B1520", sun: "#FFD1A6" },
  { bg: "#B5A83B", fg: "#26210B", sky: "#F3D32C", hill: "#4A5D23", sun: "#FFF7B2" },
  { bg: "#354F6B", fg: "#EBF1F5", sky: "#7DA7C8", hill: "#21354A", sun: "#FFE7A3" },
  { bg: "#CBB35C", fg: "#6B2918", sky: "#E6A962", hill: "#7A4326", sun: "#FFE596" },
  { bg: "#6C8C94", fg: "#F2F6F7", sky: "#6EA4BF", hill: "#2D4C3E", sun: "#FFE89E" },
  { bg: "#7C4A32", fg: "#F5E6D3", sky: "#D99B66", hill: "#4D2B1B", sun: "#FFF0BA" },
  { bg: "#CFC7B8", fg: "#5E402E", sky: "#B8D4E3", hill: "#5C7658", sun: "#FFF4C2" },
  { bg: "#4E5D42", fg: "#F0EAD8", sky: "#C7D3A8", hill: "#2F3B26", sun: "#FFF3B8" },
  { bg: "#8A3B4C", fg: "#F6E3E7", sky: "#E09BA8", hill: "#541E2B", sun: "#FFE8B5" },
  { bg: "#463C35", fg: "#E8D8B9", sky: "#B8A590", hill: "#29221E", sun: "#FFE6A1" }
];

export interface DemoBookSeed {
  title: string;
  author: string;
  year: string;
  category: string;
  chapters: number;
  blurb: string;
}

export const DEMO_BOOKS_SEED: DemoBookSeed[] = [
  { title: "Tuổi Trẻ Đáng Giá Bao Nhiêu", author: "Rosie Nguyễn", year: "2021", category: "Kỹ năng & Sống đẹp", chapters: 15, blurb: "Những trang viết truyền cảm hứng tự học, xê dịch và khám phá bản thân trong năm tháng thanh xuân." },
  { title: "Đi Tìm Lẽ Sống", author: "Viktor Frankl", year: "2022", category: "Kỹ năng & Sống đẹp", chapters: 9, blurb: "Sức mạnh của niềm tin và ý nghĩa cuộc sống giúp con người vượt qua nghịch cảnh khắc nghiệt nhất." },
  { title: "Hiểu Về Trái Tim", author: "Minh Niệm", year: "2021", category: "Kỹ năng & Sống đẹp", chapters: 50, blurb: "Những bài thực tập chữa lành nhẹ nhàng giúp lắng nghe cảm xúc và nuôi dưỡng bình an nội tâm." },
  { title: "Chiến Binh Cầu Vồng", author: "Andrea Hirata", year: "2020", category: "Kỹ năng & Sống đẹp", chapters: 24, blurb: "Mười đứa trẻ nghèo trên đảo Belitong và nghị lực đến trường chạm tới ước mơ." },
  { title: "Đời Ngắn Đừng Ngủ Dài", author: "Robin Sharma", year: "2021", category: "Kỹ năng & Sống đẹp", chapters: 101, blurb: "Những suy ngẫm ngắn gọn, súc tích đánh thức năng lượng sống tích cực và tử tế mỗi ngày." },
  { title: "Dế Mèn Phiêu Lưu Ký", author: "Tô Hoài", year: "2019", category: "Văn học Việt Nam", chapters: 10, blurb: "Chuyến phiêu lưu kỳ thú của chú Dế Mèn qua thế giới loài vật đầy bài học nhân văn sâu sắc." },
  { title: "Số Đỏ", author: "Vũ Trọng Phụng", year: "2018", category: "Văn học Việt Nam", chapters: 20, blurb: "Tiểu thuyết trào phúng bậc thầy khắc họa bức tranh xã hội giao thời qua nhân vật Xuân Tóc Đỏ." },
  { title: "Mắt Biếc", author: "Nguyễn Nhật Ánh", year: "2019", category: "Văn học Việt Nam", chapters: 16, blurb: "Mối tình đơn phương trong veo và day dứt của Ngạn dành cho Hà Lan từ làng Đo Đo yên bình." },
  { title: "Gió Lạnh Đầu Mùa", author: "Thạch Lam", year: "2017", category: "Văn học Việt Nam", chapters: 12, blurb: "Tập truyện ngắn nhẹ nhàng, thấm đẫm tình người nơi phố huyện bình dị những ngày chớm đông." },
  { title: "Vang Bóng Một Thời", author: "Nguyễn Tuân", year: "2018", category: "Văn học Việt Nam", chapters: 11, blurb: "Mười một thiên truyện trau chuốt lưu giữ vẻ đẹp tài hoa và nét văn hóa cổ truyền Việt Nam." },
  { title: "Đất Rừng Phương Nam", author: "Đoàn Giỏi", year: "2019", category: "Văn học Việt Nam", chapters: 20, blurb: "Bức tranh thiên nhiên trù phú và con người hào sảng miền Tây Nam Bộ qua đôi mắt cậu bé An." },
  { title: "Nhà Giả Kim", author: "Paulo Coelho", year: "2020", category: "Kinh điển Thế giới", chapters: 18, blurb: "Hành trình theo đuổi vận mệnh của chàng chăn cừu Santiago băng qua sa mạc Ai Cập huyền bí." },
  { title: "Cây Cam Ngọt Của Tôi", author: "José Mauro", year: "2021", category: "Kinh điển Thế giới", chapters: 14, blurb: "Ký ức tuổi thơ trong trẻo, tinh nghịch nhưng đầy xúc động của cậu bé năm tuổi Zezé ở Brazil." },
  { title: "Hoàng Tử Bé", author: "Saint-Exupéry", year: "2020", category: "Kinh điển Thế giới", chapters: 27, blurb: "Tác phẩm kinh điển dịu dàng nhắc người lớn nhớ về cách nhìn thế giới bằng cả trái tim." },
  { title: "Ông Già Và Biển Cả", author: "Hemingway", year: "2019", category: "Kinh điển Thế giới", chapters: 8, blurb: "Khúc tráng ca cô độc nhưng kiên cường của lão ngư dân Santiago trước đại dương mênh mông." },
  { title: "Không Gia Đình", author: "Hector Malot", year: "2018", category: "Kinh điển Thế giới", chapters: 32, blurb: "Bước chân thiên lý của cậu bé Rémi cùng gánh xiếc rong ruổi khắp nước Pháp tìm lại gia đình." },
  { title: "Những Người Khốn Khổ", author: "Victor Hugo", year: "2020", category: "Kinh điển Thế giới", chapters: 45, blurb: "Bản hùng ca bất hủ về lòng nhân ái, sự cứu rỗi và phẩm giá con người qua cuộc đời Jean Valjean." },
  { title: "Trăm Năm Cô Đơn", author: "García Márquez", year: "2020", category: "Tiểu thuyết Chọn lọc", chapters: 20, blurb: "Biên niên sử huyền ảo về bảy thế hệ gia tộc Buendía tại ngôi làng Macondo kỳ diệu." },
  { title: "Người Đua Diều", author: "Khaled Hosseini", year: "2021", category: "Tiểu thuyết Chọn lọc", chapters: 25, blurb: "Câu chuyện lay động lòng người về tình bạn, lỗi lầm và hành trình chuộc lỗi dưới bầu trời Kabul." },
  { title: "Rừng Na Uy", author: "Haruki Murakami", year: "2020", category: "Tiểu thuyết Chọn lọc", chapters: 11, blurb: "Giai điệu hoài niệm trầm lắng về tuổi trẻ, tình yêu và những mất mát sâu thẳm ở Tokyo." },
  { title: "Bố Già", author: "Mario Puzo", year: "2019", category: "Tiểu thuyết Chọn lọc", chapters: 32, blurb: "Tiểu thuyết kinh điển đầy kịch tính về gia tộc Corleone, danh dự, quyền lực và gia đình." },
  { title: "Hai Số Phận", author: "Jeffrey Archer", year: "2021", category: "Tiểu thuyết Chọn lọc", chapters: 34, blurb: "Hai con người sinh cùng ngày cùng giờ ở hai chân trời đối lập và cuộc chạm trán định mệnh." },
  { title: "Đồi Gió Hú", author: "Emily Brontë", year: "2019", category: "Tiểu thuyết Chọn lọc", chapters: 34, blurb: "Mối tình mãnh liệt, hoang dại giữa khung cảnh đồng cỏ nước Anh đầy sương mù và gió lộng." },
  { title: "Muôn Kiếp Nhân Sinh", author: "Nguyên Phong", year: "2022", category: "Tri thức & Nhân sinh", chapters: 22, blurb: "Câu chuyện xuyên suốt nhiều kiếp sống mở ra góc nhìn chiêm nghiệm về luật nhân quả và vũ trụ." },
  { title: "Lược Sử Loài Người", author: "Yuval Harari", year: "2022", category: "Tri thức & Nhân sinh", chapters: 20, blurb: "Bức tranh toàn cảnh sống động về chặng đường tiến hóa, văn minh và tương lai của nhân loại." },
  { title: "Tư Duy Nhanh Và Chậm", author: "Daniel Kahneman", year: "2021", category: "Tri thức & Nhân sinh", chapters: 38, blurb: "Khám phá hai hệ thống dẫn dắt cách con người suy nghĩ, phán đoán và đưa ra quyết định." },
  { title: "Suối Nguồn", author: "Ayn Rand", year: "2021", category: "Tri thức & Nhân sinh", chapters: 28, blurb: "Câu chuyện mạnh mẽ về kiến trúc sư Howard Roark và đam mê sáng tạo độc lập không thỏa hiệp." },
  { title: "Hà Nội Băm Sáu Phố Phường", author: "Thạch Lam", year: "2018", category: "Tri thức & Nhân sinh", chapters: 21, blurb: "Tập tùy bút tinh tế lưu giữ hồn cốt ẩm thực, nếp sống và vẻ đẹp trầm mặc của Hà Nội xưa." },
  { title: "Bắt Trẻ Đồng Xanh", author: "J.D. Salinger", year: "2020", category: "Tri thức & Nhân sinh", chapters: 26, blurb: "Những ngày lang thang đầy trăn trở của Holden Caulfield giữa ngưỡng cửa trưởng thành." },
  { title: "Chí Phèo", author: "Nam Cao", year: "2018", category: "Văn học Việt Nam", chapters: 9, blurb: "Tuyệt phẩm văn học hiện thực về khát vọng lương thiện cháy bỏng nơi làng Vũ Đại." }
];

export const READING_QUOTES: string[] = [
  "“Một cuốn sách thực sự hay nên đọc trong tuổi trẻ, rồi đọc lại khi đã trưởng thành.”",
  "“Căn phòng không có sách giống như cơ thể không có tâm hồn.”",
  "“Đọc sách là trò chuyện với những tâm hồn đồng điệu vượt qua mọi khoảng cách thời gian.”",
  "“Mỗi lần lật một trang giấy ấm là mở ra một khoảng lặng bình yên cho riêng mình.”"
];

export const ADMIN_SEC_META: Record<AdminSectionKey, { title: string; desc: string }> = {
  overview: { title: "Tổng quan & Phân tích hệ thống", desc: "" },
  catalog: { title: "Quản lý danh mục sách", desc: "" },
  moderation: { title: "Duyệt sách & Quản lý kệ chung", desc: "" },
  users: { title: "Quản lý tài khoản thành viên", desc: "" },
  feedbacks: { title: "Hộp thư góp ý thành viên", desc: "" },
  library: { title: "Kho sách gốc tĩnh (Repo)", desc: "" }
};
