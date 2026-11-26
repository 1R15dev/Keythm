# Keythm

현재 로컬 수정본의 GitHub 기록과 앞으로의 저장 방법은
[GitHub 변경 이력](docs/github-history.md)을 참고하세요.

## Python 설치 없이 실행

현재 브랜치의 로컬 수정은 기존 배포 앱에 포함되지 않습니다.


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

## 화면 사용

- 오른쪽 위 **라이트 / 다크** 버튼으로 화면 모드를 즉시 전환합니다.
- 선택은 profile.json 옆의 settings.json에 저장되어 다음 실행에도 유지됩니다.
  화면 모드를 바꿔도 학습 중인 데이터와 입력 수집은 유지됩니다.
- **학습 시작** 후 수집에 동의하면 키보드 4구간, 마우스 3구간의 진행률이 표시됩니다.
  6초마다 분석하며, 입력이 부족한 구간은 진행률에 반영되지 않습니다.
- 학습 중에는 **입력 연습 공간**을 클릭하고 타이핑할 수 있습니다.
  글자 내용은 표시하거나 저장하지 않고, 동의한 전역 수집기가 행동 통계만 계산합니다.
- 학습이 끝나면 **실시간 비교 시작**을 사용할 수 있습니다.
  비교 중 표시되는 작은 창과 대화상자에도 선택한 화면 모드가 적용됩니다.


## macOS 실행

이 수정본은 Python 3.12.16, macOS 26.3, pynput 1.8.1에서 확인했습니다.
기존에 설치한 가상환경을 그대로 사용하세요.

```sh
cd ~/Documents/Keythm-main
~/.venv312/bin/python keythm.py
```

macOS에서 pynput이 백그라운드 스레드로 입력기 정보를 조회하면
`TSMGetInputSourceProperty`와 `dispatch_assert_queue`에서 SIGTRAP으로
종료될 수 있습니다. features.py의 macOS 전용 어댑터가 입력기 정보를
메인 스레드에서 복사하고, 수집 스레드에는 복사한 값만 전달합니다.
Windows 경로와 입력 수집 동의 절차는 그대로입니다.
이 어댑터는 pynput 내부 API를 사용하므로 requirements.txt의 버전을
유지하고, 버전을 변경할 때 아래 회귀 검사를 다시 실행하세요.

```sh
~/.venv312/bin/python -m unittest discover -s tests -v
```

검사는 실제 입력 수집 없이 Qt 실행 루프, 네이티브 입력기 조회,
수집기 재생성, 가상 키 이벤트 처리를 확인합니다.
실제 전역 입력 수집은 앱에서 동의한 후 직접 확인해야 합니다.
앱은 실행 시와 수집 시작 전에 macOS의 기존 입력 모니터링 권한을
조회합니다. 권한이 없으면 수집을 시작하지 않고 설정 방법을 안내합니다.
권한을 요청하거나 설정을 자동으로 변경하지 않으며, 권한이 있어도
입력 수집 동의 창에서 **동의하고 시작**을 눌러야 학습과 실시간 비교가 시작됩니다.

시스템 설정 → 개인정보 보호 및 보안 → 입력 모니터링에서
실행한 앱(Python, Terminal 또는 VS Code)의 권한을 직접 확인하세요.
Python이 목록에 없으면 + 버튼으로 앱의 안내에 표시되는 Python.app을
추가할 수 있습니다. 권한 변경 후 해당 앱과 Keythm을 종료했다가 다시 여세요.
이 앱은 입력을 관찰하는 listen-only 방식이며 입력을 제어하지 않습니다.
손쉬운 사용 권한 경고만으로 수집 가능 여부를 판단하지 않습니다.
권한을 허용하는 것만으로 위 스레드 충돌이 고쳐지지는 않습니다.

macOS에서는 설치된 Apple SD Gothic Neo를 사용하며, 없으면 Qt의 시스템
기본 글꼴을 사용합니다. 다른 운영체제도 시스템 기본 글꼴을 사용합니다.
macOS에 없는 Malgun Gothic을 강제하지 않습니다.

## 앱 빌드

`build_app.py`를 대상 운영체제에서 실행하면 앱과 ZIP을 생성하고 앱 내부 실행 파일의 자체 테스트를 수행합니다. `python -m pip install -r requirements.txt pyinstaller==6.22.3` 후 `python build_app.py`를 실행하세요. macOS와 Windows의 의존성은 해당 운영체제에서 묶습니다. GitHub Actions의 Build downloadable apps 워크플로는 `v`로 시작하는 버전 태그를 올리면 두 종류의 Mac 앱과 Windows 앱을 생성하고 동일 릴리스에 게시합니다. 빌드 실패 시 릴리스는 게시하지 않습니다.
