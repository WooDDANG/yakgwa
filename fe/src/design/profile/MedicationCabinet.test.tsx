import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import MedicationCabinet from "./MedicationCabinet";
import { cabinetMedications } from "./profilePreview";
import type { CabinetMedication } from "./profilePreview";

test("복용약이 2개이면 전체를 미리 보여주고 더보기는 표시하지 않는다", () => {
  render(<MedicationCabinet medications={cabinetMedications.slice(0, 2)} />);
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(
    screen.queryByRole("button", { name: "내 복용약 보관함 더보기" })
  ).toBeNull();
});

test("정확히 3개인 기본 보관함에도 더보기를 표시하고 같은 3개를 모달에서 확인한다", () => {
  render(<MedicationCabinet />);
  fireEvent.click(
    screen.getByRole("button", { name: "내 복용약 보관함 더보기" })
  );
  const dialog = screen.getByRole("dialog", { name: "내 복용약 보관함" });
  expect(within(dialog).getAllByRole("listitem")).toHaveLength(3);
  for (const medication of cabinetMedications) {
    expect(within(dialog).getByText(medication.name)).toBeTruthy();
    expect(within(dialog).getByText(medication.detail)).toBeTruthy();
  }
  fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test("긴 보관함은 본문 3개와 모달 전체 항목을 구분하며 Escape로 닫으면 더보기에 초점을 돌린다", () => {
  const medications: CabinetMedication[] = Array.from(
    { length: 15 },
    (_, index) => ({
      id: `long-cabinet-${index}`,
      name: `보관함 예시 약 ${index + 1}`,
      detail:
        index % 2 ? `서류 확인 항목 ${index + 1}` : `1일 ${index + 1}회 1정`,
      warning: index % 2 === 1,
    })
  );
  render(<MedicationCabinet medications={medications} />);
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(screen.queryByText(medications[3]!.name)).toBeNull();
  const more = screen.getByRole("button", { name: "내 복용약 보관함 더보기" });
  more.focus();
  fireEvent.click(more);
  const dialog = screen.getByRole("dialog", { name: "내 복용약 보관함" });
  const allMedications = within(dialog).getByRole("region", {
    name: "보관한 복용약 전체 목록",
  });
  expect(within(allMedications).getAllByRole("listitem")).toHaveLength(
    medications.length
  );
  for (const medication of medications) {
    expect(within(allMedications).getByText(medication.name)).toBeTruthy();
    expect(within(allMedications).getByText(medication.detail)).toBeTruthy();
  }
  expect(document.body.style.overflow).toBe("hidden");
  fireEvent(dialog, new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(more);
  expect(document.body.style.overflow).not.toBe("hidden");
  expect(fetch).not.toHaveBeenCalled();
});
