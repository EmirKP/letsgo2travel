// A selected .eml is data only. Accept one plain body, never message
// headers, HTML, forwarded messages or attachments. Use paste for other mail.
const MAX_FILE = 1024 * 1024;
const MAX_BODY = 24_000;
const reject = (): never => { throw new Error("Unsupported reservation text"); };

function decode(raw: string, encoding: string, charset: string) {
  let bytes = raw;
  if (encoding === "base64") {
    bytes = atob(raw.replace(/[\r\n\t ]/g, ""));
  } else if (encoding === "quoted-printable") {
    bytes = raw.replace(/=\r?\n/g, "");
    if (/=(?![0-9a-f]{2})/i.test(bytes)) reject();
    bytes = bytes.replace(/=([0-9a-f]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
  } else if (!["7bit", "8bit", ""].includes(encoding)) reject();
  if (!["utf-8","utf8","us-ascii","iso-8859-1","iso-8859-9","windows-1252","windows-1254"].includes(charset)) reject();
  if (bytes.length > 4 * MAX_BODY) reject();
  return new TextDecoder(charset, { fatal:true }).decode(Uint8Array.from(bytes, c => c.charCodeAt(0)));
}

function plainParts(raw: string, depth = 0): string[] {
  if (depth > 4) reject();
  const start = raw.indexOf("\n\n");
  if (start < 1 || start > 32768) reject();
  const headers = raw.slice(0, start).replace(/\n[ \t]+/g, " ").split("\n");
  const header = (name:string) => {
    const lines = headers.filter(line => line.toLowerCase().startsWith(name + ":"));
    if (lines.length > 1) reject();
    return lines[0]?.slice(name.length + 1).trim() ?? "";
  };
  const type = header("content-type") || "text/plain";
  const disposition = header("content-disposition");
  if ((disposition && !/^inline(?:;|$)/i.test(disposition)) || /;\s*(?:file)?name\*?\s*=/i.test(type + ";" + disposition)) return [];
  const media = type.split(";")[0].trim().toLowerCase();
  const body = raw.slice(start + 2);
  if (media === "text/plain") {
    const charset = /;\s*charset\s*=\s*"?([\w-]+)/i.exec(type)?.[1].toLowerCase() || "utf-8";
    return [decode(body, header("content-transfer-encoding").toLowerCase(), charset)];
  }
  if (!["multipart/alternative","multipart/mixed","multipart/related"].includes(media)) return [];
  const boundary = /;\s*boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(type);
  const token = boundary?.[1] || boundary?.[2];
  if (!token || token.length > 70) return reject();
  const parts: string[] = [];
  let partStart = -1, count = 0;
  const separator = "--" + token;
  for (let i = 0; i < body.length;) {
    const end = body.indexOf("\n", i);
    const line = body.slice(i, end < 0 ? body.length : end).trimEnd();
    if (line === separator || line === separator + "--") {
      if (++count > 48) reject();
      if (partStart !== -1) parts.push(...plainParts(body.slice(partStart, i), depth + 1));
      if (line !== separator) return parts;
      partStart = end + 1;
    }
    if (end < 0) break;
    i = end + 1;
  }
  return reject();
}

export async function readReservationText(file: File) {
  if (!/\.(txt|eml)$/i.test(file.name) || !file.size || file.size > MAX_FILE) reject();
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length !== file.size) reject();
  let text: string;
  if (/\.eml$/i.test(file.name)) {
    let raw = "";
    for (let offset=0; offset<bytes.length; offset+=8192) raw += String.fromCharCode(...bytes.subarray(offset, offset+8192));
    const parts = plainParts(raw.replace(/\r\n/g,"\n"));
    if (parts.length !== 1) reject();
    text = parts[0];
  } else {
    text = new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  }
  if (!text.trim() || text.length > MAX_BODY || text.includes("\0")) reject();
  return text;
}
