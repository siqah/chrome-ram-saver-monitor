"use strict";

// Injected into a page. Looks only at whether a field differs from its
// starting value. It does not return the typed text.
function pageHasUnsavedInput() {
  const fields = document.querySelectorAll("input, textarea, select");
  for (const field of fields) {
    if (field.disabled || field.readOnly) continue;
    const type = (field.type || "").toLowerCase();
    if (["hidden", "submit", "button", "reset", "image", "file"].includes(type)) continue;
    if (field instanceof HTMLInputElement && (type === "checkbox" || type === "radio")) {
      if (field.checked !== field.defaultChecked) return true;
      continue;
    }
    if (field instanceof HTMLSelectElement) {
      const selected = [...field.options].filter(option => option.selected).map(option => option.value).join("\n");
      const initial = [...field.options].filter(option => option.defaultSelected).map(option => option.value).join("\n");
      if (selected !== initial) return true;
      continue;
    }
    if (field.value !== field.defaultValue) return true;
  }
  for (const field of document.querySelectorAll("[contenteditable=''], [contenteditable='true']")) {
    if ((field.textContent || "").trim()) return true;
  }
  return false;
}
