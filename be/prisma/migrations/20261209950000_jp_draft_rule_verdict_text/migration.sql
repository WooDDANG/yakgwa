-- 초안 규칙의 결과값 열에는 설명이 붙은 자유 문장이 있다(최대 92자). 초안은 어휘를 참조하지 않으므로 길이만 넓힌다.
ALTER TABLE `jp_draft_rule` MODIFY `verdict` VARCHAR(255) NOT NULL, MODIFY `verdict_otherwise` VARCHAR(255) NULL;
