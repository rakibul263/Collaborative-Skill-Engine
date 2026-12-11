const normalize = (s = "") => {
  const raw =
    typeof s === "object" && s !== null
      ? String(s.label || s.original || s.name || "")
      : String(s || "");
  return raw
    .toLowerCase()
    .replace(/\.js/g, "")
    .replace(/\s+/g, "")
    .replace(/[^a-z0-9]/g, "");
};

module.exports = { normalize };
