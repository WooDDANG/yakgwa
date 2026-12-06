import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import App from "../App";

export function renderApp(path = "/") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );
}

export function searchFor(query: string) {
  fireEvent.change(
    screen.getByRole("searchbox", { name: "약 이름 또는 성분 검색" }),
    { target: { value: query } }
  );
}

export const tylenol = {
  medicationId: "00000000-0000-4000-8000-000000000001",
  productName: "타이레놀정500밀리그램",
  manufacturer: "한국존슨앤드존슨",
  dosageForm: "정제",
  category: "해열진통제",
  imageUrl: null,
  strengths: [
    {
      whoInn: "paracetamol",
      amount: "500",
      amountUnit: "mg",
      basisQuantity: "1",
      basisUnit: "tablet",
    },
  ],
};
