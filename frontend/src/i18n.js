import i18n from "i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import { initReactI18next } from "react-i18next";
import en from "./locales/en.json";
import hi from "./locales/hi.json";

export const supportedLanguages = [
  { code: "en", name: "English", nativeName: "English" },
  { code: "hi", name: "Hindi", nativeName: "हिन्दी" }
];

export function normalizeLanguage(language) {
  const value = String(language || "en").trim().toLowerCase();
  return value === "hi" || value.startsWith("hi-") ? "hi" : "en";
}

const resources = { en: { translation: en }, hi: { translation: hi } };
export function applyLanguageDirection(language) {
  const normalized = normalizeLanguage(language);
  document.documentElement.lang = normalized;
  document.documentElement.dir = "ltr";
  document.documentElement.dataset.contentDirection = "ltr";
}

if (!i18n.isInitialized) {
  i18n.use(LanguageDetector).use(initReactI18next).init({
    resources,
    fallbackLng: "en",
    supportedLngs: ["en", "hi"],
    nonExplicitSupportedLngs: true,
    interpolation: { escapeValue: false },
    detection: {
      order: ["localStorage", "navigator"],
      lookupLocalStorage: "cueops_language",
      caches: ["localStorage"]
    },
    returnNull: false
  });
}

i18n.on("languageChanged", (language) => {
  applyLanguageDirection(language);
  try { localStorage.setItem("cueops_language", language); } catch {}
});
applyLanguageDirection(normalizeLanguage(i18n.resolvedLanguage || i18n.language || "en"));

export default i18n;
