function formatDateTime(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function money(n) {
  return Number(n || 0).toFixed(2);
}

function row(label, value) {
  const l = label.length > 36 ? label.slice(0, 36) : label.padEnd(36);
  return `${l}${String(value).padStart(12)}`;
}

module.exports = { formatDateTime, money, row };
