const SOURCE_DETAILS: readonly {
  id: string;
  url: string;
  title: string;
}[] = [
  {
    id: "jp-customs-act",
    url: "https://laws.e-gov.go.jp/law/329AC0000000061",
    title: "관세법",
  },
  {
    id: "jp-designated-substances-ordinance",
    url: "https://laws.e-gov.go.jp/law/419M60000100014",
    title: "지정약물 성령",
  },
  {
    id: "jp-narcotics-act",
    url: "https://laws.e-gov.go.jp/law/328AC0000000014",
    title: "마약 및 향정신약 단속법",
  },
  {
    id: "jp-narcotics-act-rules",
    url: "https://laws.e-gov.go.jp/law/328M50000100014",
    title: "마약 및 향정신약 단속법 시행규칙",
  },
  {
    id: "jp-narcotics-designation-order",
    url: "https://laws.e-gov.go.jp/law/402CO0000000238",
    title: "마약·향정신약 등 지정령",
  },
  {
    id: "jp-pmd-act",
    url: "https://laws.e-gov.go.jp/law/335AC0000000145",
    title: "의약품·의료기기 등 법(약기법)",
  },
  {
    id: "jp-pmd-act-rules",
    url: "https://laws.e-gov.go.jp/law/336M50000100001",
    title: "의약품·의료기기 등 법 시행규칙",
  },
  {
    id: "jp-stimulants-act",
    url: "https://laws.e-gov.go.jp/law/326AC0100000252",
    title: "각성제 단속법",
  },
  {
    id: "jp-stimulant-raw-materials-order",
    url: "https://laws.e-gov.go.jp/law/408CO0000000023",
    title: "각성제 원료 지정령",
  },
  {
    id: "jp-customs-answer-9005-en",
    url: "https://www.customs.go.jp/english/c-answer_e/sonota/9005_e.htm",
    title: "세관 안내 9005 (영문)",
  },
  {
    id: "jp-customs-answer-9005-ja",
    url: "https://www.customs.go.jp/tetsuzuki/c-answer/sonota/9005_jr.htm",
    title: "세관 안내 9005 (일문)",
  },
  {
    id: "jp-customs-faq-1805",
    url: "https://www.customs.go.jp/english/c-answer_e/imtsukan/1805_e.htm",
    title: "의약품·화장품 반입 FAQ 1805",
  },
  {
    id: "jp-customs-faq-1806",
    url: "https://www.customs.go.jp/english/c-answer_e/imtsukan/1806_e.htm",
    title: "의약품·화장품 반입 FAQ 1806",
  },
  {
    id: "jp-customs-passenger-clearance",
    url: "https://www.customs.go.jp/english/summary/passenger.htm",
    title: "입국 여행자 통관 안내",
  },
  {
    id: "jp-customs-prohibited-items",
    url: "https://www.customs.go.jp/mizugiwa/kinshi.htm",
    title: "수출입 금지·규제 품목 안내",
  },
  {
    id: "jp-impconf-about",
    url: "https://impconf.mhlw.go.jp/about_en.htm",
    title: "수입확인증(약감증명) 온라인 신청 안내",
  },
  {
    id: "mhlw-personal-import",
    url: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iyakuhin/kojinyunyu/topics/tp010401-1_00001.html",
    title: "개인 휴대 의약품 반입 안내 (영문)",
  },
  {
    id: "mhlw-personal-import-ja",
    url: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iyakuhin/kojinyunyu/topics/tp010401-1.html",
    title: "개인 휴대 의약품 반입 안내 (일문)",
  },
  {
    id: "mhlw-personal-import-faq",
    url: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryou/topics/bukyoku/iyaku/kojinyunyu/faq.html",
    title: "의약품 개인수입 Q&A",
  },
  {
    id: "mhlw-import-qa",
    url: "https://www.mhlw.go.jp/content/001686827.pdf",
    title: "의약품 등 수입 절차 Q&A",
  },
  {
    id: "kantoshinetsu-psychotropics-total",
    url: "https://kouseikyoku.mhlw.go.jp/kantoshinetsu/shinsei/matori/keitai2.html",
    title: "향정신성의약품 휴대 반입 기준 안내",
  },
  {
    id: "ncd-application",
    url: "https://www.ncd.mhlw.go.jp/en/application2.html",
    title: "통제 의약품 휴대 반입 신청 안내 (영문)",
  },
  {
    id: "ncd-application-ja",
    url: "https://www.ncd.mhlw.go.jp/shinsei6.html",
    title: "통제 의약품 휴대 반입 신청 안내 (일문)",
  },
  {
    id: "ncd-controlled-list",
    url: "https://www.ncd.mhlw.go.jp/dl_data/keitai/cotrolled_substances_list20241212%20.pdf",
    title: "규제 물질 목록",
  },
  {
    id: "ncd-psychotropics-list",
    url: "https://www.ncd.mhlw.go.jp/dl_data/keitai/total.pdf",
    title: "향정신성의약품 휴대 반입 상한 목록",
  },
  {
    id: "incb-jpn-2014",
    url: "https://www.incb.org/documents/Travellers/files/JPN_ENG_2014.pdf",
    title: "일본 여행자 통제 의약품 안내 (2014)",
  },
  {
    id: "incb-travellers",
    url: "https://www.incb.org/incb/en/travellers/index.html",
    title: "국제 여행자 통제 의약품 규정 안내",
  },
  {
    id: "incb-yellow-list-65",
    url: "https://www.incb.org/incb/uploads/documents/Narcotic-Drugs/Yellow_List/65th_Edition/YL_65th_EN_unedited.pdf",
    title: "마약류 목록 (Yellow List 65판)",
  },
  {
    id: "un-travellers-guidelines-2003",
    url: "https://www.incb.org/incb/uploads/documents/Psychotropics/guidelines/travel-regulations/Intl_guidelines_travell_study/12-57111_ENG_Ebook.pdf",
    title: "국제 여행자 통제 의약품 지침 (2003)",
  },
  {
    id: "wco-rkc-annex-j",
    url: "https://www.wcoomd.org/en/topics/facilitation/instrument-and-tools/conventions/pf_revised_kyoto_conv/kyoto_new/spanj.aspx",
    title: "개정 교토협약 특별부속서 J (여행자)",
  },
];

const detailById = new Map(SOURCE_DETAILS.map((item) => [item.id, item.title]));
const detailByUrl = new Map(
  SOURCE_DETAILS.map((item) => [item.url, item.title])
);

export function sourceDetailTitleById(id: string): string | undefined {
  return detailById.get(id);
}

export function sourceDetailTitleByUrl(url?: string): string | undefined {
  return url ? detailByUrl.get(url) : undefined;
}
