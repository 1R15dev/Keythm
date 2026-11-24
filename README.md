# Keythm

## Python 설치 없이 실행

[다운로드 페이지](https://github.com/1R15dev/Keythm/releases/latest)의 Assets에서 컴퓨터에 맞는 파일을 받으세요. 비공개 저장소이므로 초대를 수락한 GitHub 계정으로 로그인해야 합니다.

- M1/M2/M3/M4 등 Apple Silicon Mac은 `Keythm-macOS-arm64.zip`
- Intel Mac은 `Keythm-macOS-x86_64.zip`
- Windows 64비트는 `Keythm-Windows-x64.zip`

Mac에서는 압축을 풀고 `Keythm.app`을 응용 프로그램 폴더에 옮긴 뒤 실행합니다. 시스템 설정의 개인정보 보호 및 보안에서 앱 실행 승인과 Keythm의 손쉬운 사용·입력 모니터링 권한이 필요할 수 있습니다. 권한을 허용한 뒤 앱을 완전히 종료하고 다시 실행하세요. 현재 앱은 개발자 ID 공증을 받지 않은 임시 서명 앱이므로 macOS에서 최초 실행 승인을 요청할 수 있습니다. 조직에서 실행을 금지하는 Mac에서는 관리자 승인이 필요합니다. 빌드는 macOS 15에서 검사하며 macOS 13 이상을 대상으로 합니다. iPhone/iPad용 앱은 제공하지 않습니다.

Python과 라이브러리는 다운로드한 앱 안에 포함됩니다. 아래 개발용 설치 명령은 소스를 수정할 때 사용합니다.

## VS Code 개발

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

## 앱 빌드

`build_app.py`를 대상 운영체제에서 실행하면 앱과 ZIP을 생성하고 앱 내부 실행 파일의 자체 테스트를 수행합니다. `python -m pip install -r requirements.txt pyinstaller==6.22.3` 후 `python build_app.py`를 실행하세요. macOS와 Windows의 의존성은 해당 운영체제에서 묶습니다. GitHub Actions의 Build downloadable apps 워크플로는 `v`로 시작하는 버전 태그를 올리면 두 종류의 Mac 앱과 Windows 앱을 생성하고 동일 릴리스에 게시합니다. 빌드 실패 시 릴리스는 게시하지 않습니다.

