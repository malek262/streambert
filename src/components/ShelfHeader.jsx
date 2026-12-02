import { ChevronRightIcon } from "./Icons";
import { useTranslation } from "react-i18next";

export default function ShelfHeader({ title, onViewAll, children }) {
  const { t } = useTranslation();
  return (
    <div className="section-title">
      {children || title}
      {onViewAll && (
        <button className="shelf-view-all" onClick={onViewAll} type="button">
          {t("home.viewAll")}
          <ChevronRightIcon size={15} />
        </button>
      )}
    </div>
  );
}
