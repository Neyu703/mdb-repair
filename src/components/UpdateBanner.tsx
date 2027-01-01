import { useEffect, useRef } from "react";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { useDispatch, useSelector } from "react-redux";
import { Button } from "@neyu703/react-lib";
import type { RootState } from "../store/diagnosis";
import { dismissed, installFailed, installing, offered } from "../store/update";
import { findUpdate } from "./desktopUpdater";
import type { PendingUpdate } from "./desktopUpdater";
import styles from "./UpdateBanner.module.scss";

/** Offers a newer desktop app at start; renders nothing in the browser. */
export function UpdateBanner(): JSX.Element | null {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const state = useSelector((app: RootState) => app.update);
  const pending = useRef<PendingUpdate | null>(null);

  useEffect(() => {
    void findUpdate().then((found) => {
      if (!found) return;
      pending.current = found;
      dispatch(offered(found.version));
    });
  }, [dispatch]);

  if (state.status === "idle") return null;
  const busy = state.status === "installing";

  const install = (): void => {
    dispatch(installing());
    pending.current?.install().catch(() => dispatch(installFailed()));
  };

  return (
    <div className={styles.banner} role="status">
      <p>{t(state.status === "failed" ? "update.failed" : busy ? "update.installing" : "update.available", { version: state.version })}</p>
      {!busy && (
        <div className={styles.actions}>
          <Button size="small" variant="primary" onClick={install}>
            {t(state.status === "failed" ? "update.retry" : "update.install")}
          </Button>
          <Button size="small" onClick={() => dispatch(dismissed())}>
            {t("update.later")}
          </Button>
        </div>
      )}
    </div>
  );
}
