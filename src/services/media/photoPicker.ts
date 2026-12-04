/**
 * 웹/모바일 브라우저 공용 이미지 선택 헬퍼
 */
export function pickImageFilesFromBrowser(multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = multiple;
    input.onchange = () => {
      const files = Array.from(input.files ?? []);
      resolve(files);
    };
    input.click();
  });
}
