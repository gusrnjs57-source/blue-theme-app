"""Blue Tidy 실행 파일 (PyInstaller 진입점)."""
import sys

from bluetidy.app import main

if __name__ == "__main__":
    sys.exit(main())
