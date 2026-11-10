# Keythm

VS Code에서 이 폴더를 열고 Microsoft Python 확장을 설치하세요. Python 3.11과 Windows를 기준으로 합니다.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe keythm.py
```

VS Code에서 Python: Select Interpreter를 실행해 .venv를 선택하면 F5로 디버깅할 수 있습니다.

- keythm.py: 화면, 관리자 학습, 일치도 계산, 오버레이
- features.py: 키보드와 마우스 입력에서 행동 통계 추출

입력 수집은 동의 후 시작되며 입력 문자를 저장하지 않습니다.

