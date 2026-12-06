import arrow from "../../assets/icons/arrow.svg?no-inline";
import camera from "../../assets/icons/camera.svg?no-inline";
import checklist from "../../assets/icons/checklist.svg?no-inline";
import chevron from "../../assets/icons/chevron.svg?no-inline";
import close from "../../assets/icons/close.svg?no-inline";
import history from "../../assets/icons/history.svg?no-inline";
import info from "../../assets/icons/info.svg?no-inline";
import pill from "../../assets/icons/pill.png?no-inline";
import plane from "../../assets/icons/plane.svg?no-inline";
import reset from "../../assets/icons/reset.svg?no-inline";
import restore from "../../assets/icons/restore.svg?no-inline";
import search from "../../assets/icons/search.svg?no-inline";
import statusClear from "../../assets/icons/status-clear.svg?no-inline";
import statusConditional from "../../assets/icons/status-conditional.svg?no-inline";
import statusProhibited from "../../assets/icons/status-prohibited.svg?no-inline";
import statusUnknown from "../../assets/icons/status-unknown.svg?no-inline";
import takeoff from "../../assets/icons/takeoff.svg?no-inline";

export const iconSources = {
  arrow,
  camera,
  checklist,
  chevron,
  close,
  history,
  info,
  pill,
  plane,
  reset,
  restore,
  search,
  statusClear,
  statusConditional,
  statusProhibited,
  statusUnknown,
  takeoff,
};

export type IconName = keyof typeof iconSources;
