# CueOps language scope: English and Hindi only

The language selector and backend preference validation are intentionally restricted to:
- English (`en`)
- Hindi (`hi`)

Legacy saved preferences using any other language code are normalized to English when preferences are loaded. New API updates accept only `en` or `hi`. The frontend always keeps the application direction LTR; Arabic/Urdu RTL support is no longer part of this scope.

This change does not claim full translation coverage across every application screen. Existing English/Hindi dictionaries and previously integrated translation keys remain as they were.

## Files changed
- `src/i18n.js`
- `src/pages/settings/PreferencesSettings.jsx`
- `src/components/AppLayout.jsx`
- `backend/main.py`

## Validation
Run the frontend production build and backend QA suite in the project's normal environment before deployment.
