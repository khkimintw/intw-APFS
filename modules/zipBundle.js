// 보고서 묶음 ZIP 만들기(서버·브라우저 공용). PDF는 거의 줄지 않아 압축하지 않고(STORE) 담는다.
// 한글 파일 이름은 UTF-8 표시(bit 11)로 저장되어 Windows 탐색기·macOS 모두 바로 풀린다.
import JSZip from 'jszip';

/** files: [{ name, data: Uint8Array|ArrayBuffer }] → Uint8Array */
export async function buildZip(files, date = new Date()) {
  const zip = new JSZip();
  for (const file of files) zip.file(file.name, file.data, { binary: true, date, compression: 'STORE' });
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE', platform: 'DOS' });
}

/** 확인용: ZIP을 풀어 이름·크기 목록과 CRC 검사 결과를 돌려준다. */
export async function readZip(bytes) {
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const out = [];
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const data = await entry.async('uint8array');
    out.push({ name: entry.name, size: data.length, data });
  }
  return out;
}
