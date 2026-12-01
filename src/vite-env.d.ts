/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_REQUIRE_AUTH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface WebRuntimeConfig {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  REQUIRE_AUTH?: boolean;
}

interface Window {
  __WEB_CONFIG__?: WebRuntimeConfig;
  __BOOK_TEXT__?: Record<string, string>;
  __BOOK_TITLES__?: Record<string, string>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase?: { createClient: (url: string, key: string) => any };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdfjsLib?: any;
}
