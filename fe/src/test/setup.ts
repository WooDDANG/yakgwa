import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { resetAllMedicationsCache } from "../features/medication-search/useMedicationResults";
import { fetchMock, resetApiMock } from "./apiMock";

// jsdom은 <dialog>의 showModal·close를 구현하지 않으므로 open 속성만 바꾸는 대체 구현을 둔다.
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
}

// jsdom은 scrollIntoView를 구현하지 않으므로 아무 일도 하지 않는 대체 구현을 둔다.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoView() {};
}

beforeEach(() => {
  resetApiMock();
  resetAllMedicationsCache();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
