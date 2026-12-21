// Only the selected body is parsed. Never include headers, embedded messages
// or attachments. Clients must explicitly opt into HTML text extraction.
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
  if (bytes.length > MAX_FILE) reject();
  return new TextDecoder(charset, { fatal:true }).decode(Uint8Array.from(bytes, c => c.charCodeAt(0)));
}

function entities(raw: string) {
  const names:Record<string,string>={amp:'&',lt:'<',gt:'>',nbsp:' ',quot:'"',apos:"'",rarr:'→',ndash:'–',mdash:'—',
    uuml:'ü',ouml:'ö',ccedil:'ç',scedil:'ş',gbreve:'ğ',inodot:'ı',Idot:'İ'};
  return raw.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi,(_,name:string)=>{
    if (name[0]!=='#') return Object.hasOwn(names,name) ? names[name] : ' ';
    const code = name[1].toLowerCase()==='x' ? parseInt(name.slice(2),16) : Number(name.slice(1));
    return code>=32 && code<=0x10ffff && (code<0xd800 || code>0xdfff) ? String.fromCodePoint(code) : ' ';
  });
}

// A bounded text scanner. Never render a mail document, create DOM nodes,
// process remote images, follow links, or expose URL/element attributes.
export function bookingHtmlText(html:string) {
  if (html.length>MAX_FILE || html.includes('\0')) reject();
  const output:string[]=[], hidden:string[]=[];
  for(let i=0;i<html.length;) {
    if (html[i]!=='<') {
      const next=html.indexOf('<',i);
      if (!hidden.length) output.push(entities(html.slice(i,next<0?html.length:next)).replace(/\s+/g,' '));
      if (next<0) break;
      i=next; continue;
    }
    if (html.startsWith('<!--',i)) {
      const end=html.indexOf('-->',i+4);
      if (end<0) reject();
      i=end+3; continue;
    }
    const start=++i;
    let quote='';
    while(i<html.length) {
      const char=html[i++];
      if (quote) { if (char===quote) quote=''; }
      else if (char==="'" || char==='"') quote=char;
      else if (char==='>') break;
    }
    if (html[i-1]!=='>' || quote) reject();
    const tag=html.slice(start,i-1).trim();
    const match=/^(\/?)([a-z][\w:-]*)/i.exec(tag);
    if (!match) continue;
    const name=match[2].toLowerCase();
    if (match[1]) {
      if (hidden.at(-1)===name) hidden.pop();
    } else if (!/^(br|img|meta|hr|input|link|wbr|base|area|col|embed|source|track|param)$/.test(name) &&
        !tag.endsWith('/') && (hidden.at(-1)===name ||
          /^(head|title|script|style|iframe|svg|template|noscript|object|form|textarea|blockquote)$/.test(name) ||
          /(?:\shidden\b|display\s*:\s*none|visibility\s*:\s*hidden|aria-hidden\s*=\s*["']?true)/i.test(tag))) {
      hidden.push(name);
      if (hidden.length>64) reject();
    }
    if (hidden.length) continue;
    if (/^(p|br|tr|div|li|h[1-6]|table|hr|section)$/.test(name)) output.push('\n');
    else if (/^(td|th|img)$/.test(name)) output.push(' ');
  }
  return output.join('').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'')
    .replace(/https?:\/\/\S+/gi,' ').split('\n').map(line=>line.trim().replace(/\s+/g,' ')).filter(Boolean).join('\n');
}

type Body = {html:boolean; text:()=>string};
function mailBodies(raw: string, depth = 0): Body[] {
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
  if (media === "text/plain" || media === "text/html") {
    const charset = /;\s*charset\s*=\s*"?([\w-]+)/i.exec(type)?.[1].toLowerCase() || "utf-8";
    return [{html:media==='text/html', text:()=>decode(body, header("content-transfer-encoding").toLowerCase(), charset)}];
  }
  if (!["multipart/alternative","multipart/mixed","multipart/related"].includes(media)) return [];
  const boundary = /;\s*boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(type);
  const token = boundary?.[1] || boundary?.[2];
  if (!token || token.length > 70) return reject();
  const parts: Body[] = [];
  let partStart = -1, count = 0;
  const separator = "--" + token;
  for (let i = 0; i < body.length;) {
    const end = body.indexOf("\n", i);
    const line = body.slice(i, end < 0 ? body.length : end).trimEnd();
    if (line === separator || line === separator + "--") {
      if (++count > 48) reject();
      if (partStart !== -1) parts.push(...mailBodies(body.slice(partStart, i), depth + 1));
      if (line !== separator) {
        if (media==='multipart/alternative' && parts.some(part=>!part.html)) return parts.filter(part=>!part.html);
        return parts;
      }
      partStart = end + 1;
    }
    if (end < 0) break;
    i = end + 1;
  }
  return reject();
}

export async function readReservationText(file: File, allowHTML = false) {
  const htmlFile = /\.html?$/i.test(file.name);
  if ((!/\.(txt|eml)$/i.test(file.name) && !(allowHTML && htmlFile)) || !file.size || file.size > MAX_FILE) reject();
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length !== file.size) reject();
  let text: string;
  if (/\.eml$/i.test(file.name)) {
    let raw = "";
    for (let offset=0; offset<bytes.length; offset+=8192) raw += String.fromCharCode(...bytes.subarray(offset, offset+8192));
    const parts = mailBodies(raw.replace(/\r\n/g,"\n"));
    if (parts.length !== 1 || (parts[0].html && !allowHTML)) reject();
    text = parts[0].html ? bookingHtmlText(parts[0].text()) : parts[0].text();
  } else {
    text = new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    if (htmlFile) text=bookingHtmlText(text);
  }
  if (!text.trim() || text.length > MAX_BODY || text.includes("\0")) reject();
  return text;
}
