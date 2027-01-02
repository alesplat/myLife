import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentiView } from '../DocumentiView';
import { createDefaultDocumentiData } from '../../utils/documentiEngine';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

describe('Documenti: unreadable PDF files', () => {
  let cleanup: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await cleanup?.();
    cleanup = undefined;
    vi.restoreAllMocks();
  });

  async function mount() {
    const node = document.createElement('div');
    document.body.appendChild(node);
    const root = createRoot(node);
    cleanup = async () => {
      await act(async () => { root.unmount(); });
      node.remove();
    };
    const data = createDefaultDocumentiData();
    const onNotify = vi.fn();
    const onImportDocument = vi.fn(async () => data);
    await act(async () => root.render(createElement(DocumentiView, {
      data, onChangeData: vi.fn(), onImportDocument,
      onDeleteDocument: async () => data,
      googleConnected: false, onAuthorizeDrive: async () => false, onNotify,
    })));
    const file = new File(['test'], 'unreadable.pdf', { type: 'application/pdf' });
    vi.spyOn(file, 'arrayBuffer').mockRejectedValue(new DOMException('File not readable', 'NotReadableError'));
    return { node, file, onNotify, onImportDocument };
  }

  it('handles a read failure from the file picker', async () => {
    const { node, file, onNotify, onImportDocument } = await mount();
    const input = node.querySelector<HTMLInputElement>('input[accept="application/pdf,.pdf"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onNotify).toHaveBeenCalledWith('Impossibile leggere il file PDF.');
    expect(onImportDocument).not.toHaveBeenCalled();
  });

  it('handles a read failure from drag and drop', async () => {
    const { node, file, onNotify, onImportDocument } = await mount();
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { files: [file] } });
    await act(async () => {
      node.querySelector('.documenti-view')!.dispatchEvent(event);
    });
    expect(onNotify).toHaveBeenCalledWith('Impossibile leggere il file PDF.');
    expect(onImportDocument).not.toHaveBeenCalled();
  });
});
