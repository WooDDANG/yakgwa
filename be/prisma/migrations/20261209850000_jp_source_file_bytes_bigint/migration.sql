-- 받은 원본 파일 크기가 INTEGER 최대값(2,147,483,647)을 넘는 파일이 있다(식약처 허가상세 약 2.3GB).
ALTER TABLE `jp_source_file` MODIFY `bytes` BIGINT NULL;
