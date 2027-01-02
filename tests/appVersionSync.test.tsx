import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_VERSION, formatAppVersionFooter } from '@/config/appVersion';
import { SettingsPage } from '@/pages/SettingsPage';
import { useTheaterStore } from '@/store/useTheaterStore';
import { createEmptyTheaterDatabase } from '@/types/validation';

const ROOT_DIR = resolve(process.cwd());
const DOC_FILES = [
  'docs/SPEC_1_UI_ARCH.md',
  'docs/SPEC_2_DATA_EXEC.md',
  'docs/IMPLEMENTATION_PLAN.md',
  'docs/SPEC_MOBILE_IOS.md',
  'docs/MOBILE_IMPLEMENTATION_PLAN.md',
] as const;

describe('앱 버전 단일 원본(package.json) · docs/ 동기화 · 설정 화면 표시', () => {
  beforeEach(() => {
    useTheaterStore.setState({
      db: createEmptyTheaterDatabase(),
      storageMode: 'local_test',
      syncStatus: 'idle',
      googleConnected: false,
      authUserEmail: null,
      toast: null,
    });
  });

  it('package.json version이 유효한 SemVer이며 빌드 주입 APP_VERSION과 일치한다', () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8')) as {
      version?: string;
    };
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(APP_VERSION).toBe(pkg.version);
    expect(formatAppVersionFooter(false)).toContain(`Dress Circle v${pkg.version}`);
    expect(formatAppVersionFooter(false)).toContain('· Web');
    expect(formatAppVersionFooter(true)).toContain('· iOS');
  });

  it('docs/ 5개 핵심 작업지시서의 앱 버전 표기가 package.json version과 모두 일치한다', () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8')) as {
      version: string;
    };
    const expectedTag = `v${pkg.version}`;

    for (const relPath of DOC_FILES) {
      const content = readFileSync(resolve(ROOT_DIR, relPath), 'utf8');
      const match = content.match(/\*\*앱 버전:\*\*\s*`v(\d+\.\d+\.\d+)`/);
      expect(match, `${relPath} 상단에 "**앱 버전:** \`${expectedTag}\`" 표기가 필요합니다.`).not.toBeNull();
      expect(match?.[1], `${relPath}의 버전이 package.json(${pkg.version})과 다릅니다.`).toBe(
        pkg.version,
      );
    }
  });

  it('SettingsPage 하단 푸터에 앱 버전을 표시하고 [버전 복사] 버튼으로 클립보드에 복사한다', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsPage />
      </MemoryRouter>,
    );

    const footer = screen.getByRole('contentinfo', { name: '앱 버전 정보' });
    expect(footer).toHaveTextContent(`Dress Circle v${APP_VERSION}`);

    await user.click(screen.getByRole('button', { name: '앱 버전 정보 복사' }));
    expect(writeText).toHaveBeenCalledWith(formatAppVersionFooter(false));
    expect(useTheaterStore.getState().toast?.message).toBe('앱 버전 정보를 복사했습니다.');
    writeText.mockRestore();
  });
});
