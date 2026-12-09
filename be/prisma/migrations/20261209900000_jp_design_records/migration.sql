-- CreateTable
CREATE TABLE `jp_evaluation_stage` (
    `reference_set_id` CHAR(36) NOT NULL,
    `stage` VARCHAR(16) NOT NULL,
    `seq` INTEGER NOT NULL,
    `description_ko` TEXT NOT NULL,

    PRIMARY KEY (`reference_set_id`, `stage`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_verdict` (
    `reference_set_id` CHAR(36) NOT NULL,
    `verdict` VARCHAR(48) NOT NULL,
    `description_ko` TEXT NOT NULL,

    PRIMARY KEY (`reference_set_id`, `verdict`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_verdict_precedence` (
    `reference_set_id` CHAR(36) NOT NULL,
    `verdict` VARCHAR(48) NOT NULL,
    `precedence` INTEGER NOT NULL,
    `description_ko` TEXT NOT NULL,
    `new_in_engine` BOOLEAN NOT NULL,

    PRIMARY KEY (`reference_set_id`, `verdict`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_verdict_engine_mapping` (
    `reference_set_id` CHAR(36) NOT NULL,
    `verdict` VARCHAR(48) NOT NULL,
    `engine_status` VARCHAR(32) NOT NULL,
    `required_procedure` TEXT NULL,
    `note_ko` TEXT NULL,

    PRIMARY KEY (`reference_set_id`, `verdict`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_logic_type` (
    `reference_set_id` CHAR(36) NOT NULL,
    `canonical_id` VARCHAR(64) NOT NULL,
    `stage` VARCHAR(16) NOT NULL,
    `eval_order` INTEGER NOT NULL,
    `name_ko` VARCHAR(128) NOT NULL,
    `description_ko` TEXT NOT NULL,
    `inputs_json` JSON NOT NULL,
    `outcomes_json` JSON NOT NULL,
    `existing_engine_rule_type` VARCHAR(64) NULL,
    `engine_support` VARCHAR(16) NOT NULL,
    `engine_gap_ko` TEXT NULL,
    `engine_plan` VARCHAR(64) NOT NULL,
    `engine_plan_note_ko` TEXT NULL,

    PRIMARY KEY (`reference_set_id`, `canonical_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_decision` (
    `reference_set_id` CHAR(36) NOT NULL,
    `decision_id` VARCHAR(16) NOT NULL,
    `title_ko` VARCHAR(255) NOT NULL,
    `decision` TEXT NOT NULL,
    `rationale_ko` TEXT NOT NULL,
    `is_interpretation` BOOLEAN NOT NULL,
    `question_ids_json` JSON NOT NULL,
    `canonical_ids_json` JSON NOT NULL,
    `parameters_json` JSON NOT NULL,
    `decided_at` VARCHAR(16) NOT NULL,
    `decided_by` VARCHAR(32) NOT NULL,

    PRIMARY KEY (`reference_set_id`, `decision_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_draft_logic_type` (
    `reference_set_id` CHAR(36) NOT NULL,
    `logic_type_id` VARCHAR(64) NOT NULL,
    `name_ko` VARCHAR(128) NOT NULL,
    `description_ko` TEXT NOT NULL,
    `applies_when` TEXT NULL,
    `inputs_json` JSON NOT NULL,
    `evaluation_steps_json` JSON NOT NULL,
    `possible_verdicts_json` JSON NOT NULL,
    `domains` VARCHAR(255) NULL,
    `variants_json` JSON NULL,

    PRIMARY KEY (`reference_set_id`, `logic_type_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_draft_logic_type_basis` (
    `reference_set_id` CHAR(36) NOT NULL,
    `logic_type_id` VARCHAR(64) NOT NULL,
    `basis_id` VARCHAR(32) NOT NULL,

    PRIMARY KEY (`reference_set_id`, `logic_type_id`, `basis_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_draft_logic_type_map` (
    `reference_set_id` CHAR(36) NOT NULL,
    `logic_type_id` VARCHAR(64) NOT NULL,
    `canonical_id` VARCHAR(64) NOT NULL,
    `role` VARCHAR(32) NULL,

    PRIMARY KEY (`reference_set_id`, `logic_type_id`, `canonical_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_draft_rule` (
    `reference_set_id` CHAR(36) NOT NULL,
    `rule_id` VARCHAR(128) NOT NULL,
    `domain` VARCHAR(64) NULL,
    `logic_type_id` VARCHAR(64) NOT NULL,
    `target_kind` VARCHAR(32) NULL,
    `target_ref` TEXT NULL,
    `target_note` TEXT NULL,
    `parameters_json` JSON NULL,
    `verdict` VARCHAR(48) NOT NULL,
    `verdict_otherwise` VARCHAR(48) NULL,
    `documents_required_json` JSON NULL,
    `priority_note` TEXT NULL,
    `effective_from` VARCHAR(16) NULL,
    `confidence` VARCHAR(16) NULL,
    `notes_ko` TEXT NULL,
    `verified` BOOLEAN NOT NULL,
    `basis_verified` BOOLEAN NULL,
    `strongest_authority` VARCHAR(32) NULL,

    PRIMARY KEY (`reference_set_id`, `rule_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_draft_rule_basis` (
    `reference_set_id` CHAR(36) NOT NULL,
    `rule_id` VARCHAR(128) NOT NULL,
    `basis_id` VARCHAR(32) NOT NULL,
    `role` VARCHAR(32) NOT NULL,

    PRIMARY KEY (`reference_set_id`, `rule_id`, `basis_id`, `role`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_draft_rule_exception` (
    `reference_set_id` CHAR(36) NOT NULL,
    `rule_id` VARCHAR(128) NOT NULL,
    `seq` INTEGER NOT NULL,
    `description_ko` TEXT NULL,
    `basis_ids_json` JSON NULL,

    PRIMARY KEY (`reference_set_id`, `rule_id`, `seq`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_draft_decision_rule` (
    `reference_set_id` CHAR(36) NOT NULL,
    `decision_id` VARCHAR(16) NOT NULL,
    `rule_id` VARCHAR(128) NOT NULL,

    PRIMARY KEY (`reference_set_id`, `decision_id`, `rule_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_draft_parameter_override` (
    `reference_set_id` CHAR(36) NOT NULL,
    `rule_id` VARCHAR(128) NOT NULL,
    `decision_id` VARCHAR(16) NOT NULL,
    `parameters_json` JSON NULL,

    PRIMARY KEY (`reference_set_id`, `rule_id`, `decision_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_curated_rule` (
    `reference_set_id` CHAR(36) NOT NULL,
    `rule_id` VARCHAR(128) NOT NULL,
    `canonical_id` VARCHAR(64) NOT NULL,
    `scope` VARCHAR(16) NOT NULL,
    `release_scope` VARCHAR(16) NOT NULL,
    `title_ko` VARCHAR(255) NULL,
    `summary_ko` TEXT NULL,
    `target_kind` VARCHAR(32) NULL,
    `target_product_class` VARCHAR(64) NULL,
    `verdict` VARCHAR(48) NOT NULL,
    `verdict_otherwise` VARCHAR(48) NULL,
    `parameters_json` JSON NULL,
    `required_procedure_json` JSON NULL,
    `user_notice_ko` TEXT NULL,
    `confidence` VARCHAR(16) NULL,
    `review_outcome` VARCHAR(32) NULL,
    `review_status` VARCHAR(32) NULL,
    `review_notes` TEXT NULL,

    PRIMARY KEY (`reference_set_id`, `rule_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_curated_rule_decision` (
    `reference_set_id` CHAR(36) NOT NULL,
    `rule_id` VARCHAR(128) NOT NULL,
    `decision_id` VARCHAR(16) NOT NULL,

    PRIMARY KEY (`reference_set_id`, `rule_id`, `decision_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_curated_rule_merge` (
    `reference_set_id` CHAR(36) NOT NULL,
    `rule_id` VARCHAR(128) NOT NULL,
    `draft_rule_id` VARCHAR(128) NOT NULL,

    UNIQUE INDEX `jp_curated_rule_merge_reference_set_id_draft_rule_id_key`(`reference_set_id`, `draft_rule_id`),
    PRIMARY KEY (`reference_set_id`, `rule_id`, `draft_rule_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_curated_dropped` (
    `reference_set_id` CHAR(36) NOT NULL,
    `draft_rule_id` VARCHAR(128) NOT NULL,
    `reason` TEXT NULL,
    `moved_to` VARCHAR(128) NULL,

    PRIMARY KEY (`reference_set_id`, `draft_rule_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_curated_open_item` (
    `reference_set_id` CHAR(36) NOT NULL,
    `item_id` INTEGER NOT NULL,
    `rule_id` VARCHAR(128) NULL,
    `question_ko` TEXT NOT NULL,

    PRIMARY KEY (`reference_set_id`, `item_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_open_question` (
    `reference_set_id` CHAR(36) NOT NULL,
    `id` INTEGER NOT NULL,
    `domain` VARCHAR(64) NULL,
    `question_ko` TEXT NOT NULL,
    `why_it_matters_ko` TEXT NULL,
    `related_rule_ids_json` JSON NULL,
    `status` VARCHAR(32) NULL,
    `decision_id` VARCHAR(16) NULL,
    `resolution_ko` TEXT NULL,

    PRIMARY KEY (`reference_set_id`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_data_requirement` (
    `reference_set_id` CHAR(36) NOT NULL,
    `requirement_id` INTEGER NOT NULL,
    `domain` VARCHAR(64) NULL,
    `field` TEXT NOT NULL,
    `why` TEXT NULL,
    `logic_type_ids_json` JSON NULL,

    PRIMARY KEY (`reference_set_id`, `requirement_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_table_provenance` (
    `reference_set_id` CHAR(36) NOT NULL,
    `table_name` VARCHAR(64) NOT NULL,
    `kind` VARCHAR(32) NOT NULL,
    `verification` TEXT NULL,
    `status` VARCHAR(32) NOT NULL,
    `note_ko` TEXT NULL,

    PRIMARY KEY (`reference_set_id`, `table_name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `jp_chembl_candidate` (
    `reference_set_id` CHAR(36) NOT NULL,
    `candidate_id` INTEGER NOT NULL,
    `substance_id` INTEGER NULL,
    `ncd_limit_id` INTEGER NULL,
    `query` TEXT NULL,
    `match_type` VARCHAR(32) NULL,
    `n_hits` INTEGER NULL,
    `chembl_id` VARCHAR(32) NULL,
    `pref_name` VARCHAR(255) NULL,
    `inn` VARCHAR(255) NULL,
    `atc` VARCHAR(64) NULL,
    `max_phase` VARCHAR(16) NULL,
    `verified` BOOLEAN NOT NULL,
    `chembl_release` VARCHAR(32) NOT NULL,

    PRIMARY KEY (`reference_set_id`, `candidate_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `jp_evaluation_stage` ADD CONSTRAINT `jp_evaluation_stage_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_verdict` ADD CONSTRAINT `jp_verdict_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_verdict_precedence` ADD CONSTRAINT `jp_verdict_precedence_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_verdict_precedence` ADD CONSTRAINT `jp_verdict_precedence_reference_set_id_verdict_fkey` FOREIGN KEY (`reference_set_id`, `verdict`) REFERENCES `jp_verdict`(`reference_set_id`, `verdict`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_verdict_engine_mapping` ADD CONSTRAINT `jp_verdict_engine_mapping_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_verdict_engine_mapping` ADD CONSTRAINT `jp_verdict_engine_mapping_reference_set_id_verdict_fkey` FOREIGN KEY (`reference_set_id`, `verdict`) REFERENCES `jp_verdict`(`reference_set_id`, `verdict`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_logic_type` ADD CONSTRAINT `jp_logic_type_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_logic_type` ADD CONSTRAINT `jp_logic_type_reference_set_id_stage_fkey` FOREIGN KEY (`reference_set_id`, `stage`) REFERENCES `jp_evaluation_stage`(`reference_set_id`, `stage`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_decision` ADD CONSTRAINT `jp_decision_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_logic_type` ADD CONSTRAINT `jp_draft_logic_type_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_logic_type_basis` ADD CONSTRAINT `jp_draft_logic_type_basis_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_logic_type_basis` ADD CONSTRAINT `jp_draft_logic_type_basis_reference_set_id_logic_type_id_fkey` FOREIGN KEY (`reference_set_id`, `logic_type_id`) REFERENCES `jp_draft_logic_type`(`reference_set_id`, `logic_type_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_logic_type_basis` ADD CONSTRAINT `jp_draft_logic_type_basis_reference_set_id_basis_id_fkey` FOREIGN KEY (`reference_set_id`, `basis_id`) REFERENCES `jp_legal_basis`(`reference_set_id`, `basis_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_logic_type_map` ADD CONSTRAINT `jp_draft_logic_type_map_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_logic_type_map` ADD CONSTRAINT `jp_draft_logic_type_map_reference_set_id_logic_type_id_fkey` FOREIGN KEY (`reference_set_id`, `logic_type_id`) REFERENCES `jp_draft_logic_type`(`reference_set_id`, `logic_type_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_logic_type_map` ADD CONSTRAINT `jp_draft_logic_type_map_reference_set_id_canonical_id_fkey` FOREIGN KEY (`reference_set_id`, `canonical_id`) REFERENCES `jp_logic_type`(`reference_set_id`, `canonical_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_rule` ADD CONSTRAINT `jp_draft_rule_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_rule` ADD CONSTRAINT `jp_draft_rule_reference_set_id_logic_type_id_fkey` FOREIGN KEY (`reference_set_id`, `logic_type_id`) REFERENCES `jp_draft_logic_type`(`reference_set_id`, `logic_type_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_rule_basis` ADD CONSTRAINT `jp_draft_rule_basis_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_rule_basis` ADD CONSTRAINT `jp_draft_rule_basis_reference_set_id_rule_id_fkey` FOREIGN KEY (`reference_set_id`, `rule_id`) REFERENCES `jp_draft_rule`(`reference_set_id`, `rule_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_rule_basis` ADD CONSTRAINT `jp_draft_rule_basis_reference_set_id_basis_id_fkey` FOREIGN KEY (`reference_set_id`, `basis_id`) REFERENCES `jp_legal_basis`(`reference_set_id`, `basis_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_rule_exception` ADD CONSTRAINT `jp_draft_rule_exception_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_rule_exception` ADD CONSTRAINT `jp_draft_rule_exception_reference_set_id_rule_id_fkey` FOREIGN KEY (`reference_set_id`, `rule_id`) REFERENCES `jp_draft_rule`(`reference_set_id`, `rule_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_decision_rule` ADD CONSTRAINT `jp_draft_decision_rule_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_decision_rule` ADD CONSTRAINT `jp_draft_decision_rule_reference_set_id_decision_id_fkey` FOREIGN KEY (`reference_set_id`, `decision_id`) REFERENCES `jp_decision`(`reference_set_id`, `decision_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_decision_rule` ADD CONSTRAINT `jp_draft_decision_rule_reference_set_id_rule_id_fkey` FOREIGN KEY (`reference_set_id`, `rule_id`) REFERENCES `jp_draft_rule`(`reference_set_id`, `rule_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_parameter_override` ADD CONSTRAINT `jp_draft_parameter_override_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_parameter_override` ADD CONSTRAINT `jp_draft_parameter_override_reference_set_id_rule_id_fkey` FOREIGN KEY (`reference_set_id`, `rule_id`) REFERENCES `jp_draft_rule`(`reference_set_id`, `rule_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_draft_parameter_override` ADD CONSTRAINT `jp_draft_parameter_override_reference_set_id_decision_id_fkey` FOREIGN KEY (`reference_set_id`, `decision_id`) REFERENCES `jp_decision`(`reference_set_id`, `decision_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_rule` ADD CONSTRAINT `jp_curated_rule_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_rule` ADD CONSTRAINT `jp_curated_rule_reference_set_id_canonical_id_fkey` FOREIGN KEY (`reference_set_id`, `canonical_id`) REFERENCES `jp_logic_type`(`reference_set_id`, `canonical_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_rule` ADD CONSTRAINT `jp_curated_rule_reference_set_id_verdict_fkey` FOREIGN KEY (`reference_set_id`, `verdict`) REFERENCES `jp_verdict`(`reference_set_id`, `verdict`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_rule` ADD CONSTRAINT `jp_curated_rule_reference_set_id_verdict_otherwise_fkey` FOREIGN KEY (`reference_set_id`, `verdict_otherwise`) REFERENCES `jp_verdict`(`reference_set_id`, `verdict`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_rule_decision` ADD CONSTRAINT `jp_curated_rule_decision_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_rule_decision` ADD CONSTRAINT `jp_curated_rule_decision_reference_set_id_rule_id_fkey` FOREIGN KEY (`reference_set_id`, `rule_id`) REFERENCES `jp_curated_rule`(`reference_set_id`, `rule_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_rule_decision` ADD CONSTRAINT `jp_curated_rule_decision_reference_set_id_decision_id_fkey` FOREIGN KEY (`reference_set_id`, `decision_id`) REFERENCES `jp_decision`(`reference_set_id`, `decision_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_rule_merge` ADD CONSTRAINT `jp_curated_rule_merge_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_rule_merge` ADD CONSTRAINT `jp_curated_rule_merge_reference_set_id_rule_id_fkey` FOREIGN KEY (`reference_set_id`, `rule_id`) REFERENCES `jp_curated_rule`(`reference_set_id`, `rule_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_rule_merge` ADD CONSTRAINT `jp_curated_rule_merge_reference_set_id_draft_rule_id_fkey` FOREIGN KEY (`reference_set_id`, `draft_rule_id`) REFERENCES `jp_draft_rule`(`reference_set_id`, `rule_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_dropped` ADD CONSTRAINT `jp_curated_dropped_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_dropped` ADD CONSTRAINT `jp_curated_dropped_reference_set_id_draft_rule_id_fkey` FOREIGN KEY (`reference_set_id`, `draft_rule_id`) REFERENCES `jp_draft_rule`(`reference_set_id`, `rule_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_open_item` ADD CONSTRAINT `jp_curated_open_item_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_curated_open_item` ADD CONSTRAINT `jp_curated_open_item_reference_set_id_rule_id_fkey` FOREIGN KEY (`reference_set_id`, `rule_id`) REFERENCES `jp_curated_rule`(`reference_set_id`, `rule_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_open_question` ADD CONSTRAINT `jp_open_question_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_open_question` ADD CONSTRAINT `jp_open_question_reference_set_id_decision_id_fkey` FOREIGN KEY (`reference_set_id`, `decision_id`) REFERENCES `jp_decision`(`reference_set_id`, `decision_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_data_requirement` ADD CONSTRAINT `jp_data_requirement_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_table_provenance` ADD CONSTRAINT `jp_table_provenance_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_chembl_candidate` ADD CONSTRAINT `jp_chembl_candidate_reference_set_id_fkey` FOREIGN KEY (`reference_set_id`) REFERENCES `jp_reference_set`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_chembl_candidate` ADD CONSTRAINT `jp_chembl_candidate_reference_set_id_substance_id_fkey` FOREIGN KEY (`reference_set_id`, `substance_id`) REFERENCES `jp_substance`(`reference_set_id`, `substance_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `jp_chembl_candidate` ADD CONSTRAINT `jp_chembl_candidate_reference_set_id_ncd_limit_id_fkey` FOREIGN KEY (`reference_set_id`, `ncd_limit_id`) REFERENCES `jp_carry_limit_ncd`(`reference_set_id`, `limit_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

