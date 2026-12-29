import API from "../api";

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

export const getTicketFileName = (attendee) =>
  `ticket-${attendee?.registrationNo || "member"}.png`;

// Event artwork in /public/tickets (1080 x 1920). top = where the guest details start: they are
// centred in the empty area between "One Last Dance" and the date, which differs per poster.
const TEMPLATES = {
  male: { src: "/tickets/male.jpg", top: 716, text: "#1c0620", accent: "#4b0657" }, // orange
  female: { src: "/tickets/female.jpg", top: 746, text: "#4b0657", accent: "#f25c00", qrBorder: "#4b0657" }, // white
  enclosure: { src: "/tickets/enclosure.jpg", top: 704, text: "#ffffff", accent: "#ff7a1a" }, // purple
};

// Enclosure/VIP categories get the VIP design; otherwise pick by category name, then gender
export const getEntryType = (attendee) => {
  const category = (attendee?.category?.categoryName || "").toLowerCase();
  if (/enclosure|enclousre|vip/.test(category)) return "enclosure";
  if (/female|women|lady|ladies|girl/.test(category)) return "female";
  if (/male|men|gent|boy/.test(category)) return "male";
  return attendee?.gender === "Female" ? "female" : "male";
};

export const getTicketTemplate = (attendee) => TEMPLATES[getEntryType(attendee)];

const roundRect = (ctx, x, y, w, h, r) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};

// Shrinks the font until the text fits in maxWidth
const fitText = (ctx, text, weight, size, family, maxWidth) => {
  let s = size;
  do {
    ctx.font = `${weight} ${s}px ${family}`;
    s -= 2;
  } while (ctx.measureText(text).width > maxWidth && s > 16);
};

// Redraws the stored QR image with every square exactly the same whole number of pixels.
// Scaling the image itself makes some squares wider than others, which is harder to scan.
const drawSharpQR = (ctx, qr, x, y, box) => {
  const size = qr.naturalWidth;
  const source = document.createElement("canvas");
  source.width = size;
  source.height = size;
  const sourceCtx = source.getContext("2d", { willReadFrequently: true });
  sourceCtx.drawImage(qr, 0, 0);
  const { data } = sourceCtx.getImageData(0, 0, size, size);
  const isDark = (px, py) => data[(Math.floor(py) * size + Math.floor(px)) * 4] < 128;

  // The top left corner square is 7 modules wide, which gives the number of modules
  let start = 0;
  while (start < size && !isDark(start, start)) start++;
  let end = start;
  while (end < size && isDark(end, start)) end++;
  const count = Math.round(((size - 2 * start) / ((end - start) / 7) - 17) / 4) * 4 + 17;

  // At least 3 modules of white on each side
  const module = Math.floor(box / (count + 6));
  if (!(count >= 21 && count <= 177) || module < 2) {
    ctx.drawImage(qr, x + 18, y + 18, box - 36, box - 36);
    return;
  }

  const pitch = (size - 2 * start) / count;
  const offset = Math.floor((box - module * count) / 2);
  ctx.fillStyle = "#000000";
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (isDark(start + (col + 0.5) * pitch, start + (row + 0.5) * pitch)) {
        ctx.fillRect(x + offset + col * module, y + offset + row * module, module, module);
      }
    }
  }
};

// Ticket = the event poster with name, category, reg. no. and QR printed in its empty middle.
export const generateTicketImage = async (attendee, type = "image/png") => {
  const template = getTicketTemplate(attendee);
  const font = "Sora, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  const [art] = await Promise.all([
    loadImage(template.src),
    // Canvas doesn't wait for web fonts; without this the first ticket could use another font
    Promise.all([700, 800].map((weight) => document.fonts.load(`${weight} 40px Sora`))).catch(() => {}),
  ]);

  const W = art.naturalWidth;
  const H = art.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.drawImage(art, 0, 0, W, H);

  const { top, text, accent, qrBorder } = template;
  const maxWidth = W - 280; // clear of the notches at the sides
  const name = (attendee.name || "Guest").toUpperCase();
  const category = (attendee.category?.categoryName || "General").toUpperCase();
  const regNo = attendee.registrationNo || "-";

  ctx.textAlign = "center";

  ctx.fillStyle = text;
  fitText(ctx, name, 800, 58, font, maxWidth);
  ctx.fillText(name, W / 2, top + 52);

  ctx.fillStyle = accent;
  ctx.letterSpacing = "4px";
  fitText(ctx, category, 800, 38, font, maxWidth);
  ctx.fillText(category, W / 2, top + 112);
  ctx.letterSpacing = "0px";

  ctx.fillStyle = text;
  ctx.font = `700 42px ${font}`;
  ctx.fillText(regNo, W / 2, top + 172);

  // QR on a white square so scanners read it against the poster
  const box = 480;
  const boxX = (W - box) / 2;
  const boxY = top + 192;
  ctx.fillStyle = "#ffffff";
  roundRect(ctx, boxX, boxY, box, box, 18);
  ctx.fill();
  if (qrBorder) {
    ctx.strokeStyle = qrBorder;
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  // Member lists arrive without the QR image, so fetch it for this one ticket
  const qrCode = attendee.qrCode ||
    (attendee._id ? (await API.get(`/attendees/${attendee._id}`)).data?.qrCode : null);
  if (qrCode) {
    const qr = await loadImage(qrCode);
    drawSharpQR(ctx, qr, boxX, boxY, box);
  }

  return new Promise((resolve) => canvas.toBlob(resolve, type, 0.95));
};

export const blobToDataURL = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });

export const downloadBlob = (blob, fileName) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
};
